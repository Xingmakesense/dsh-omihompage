/**
 * The one network path every GitHub request takes.
 *
 * Node's global `fetch` ignores `HTTP(S)_PROXY` unless the process was started
 * with `NODE_USE_ENV_PROXY`, which a plugin cannot retro-fit. So the transport
 * is `undici`'s `EnvHttpProxyAgent`, imported lazily: a profile that never
 * opens a GitHub card never loads it. On Windows, and only when no proxy
 * variable is set, the user's fixed system proxy is read from the registry so
 * an accelerator (Steam++ and friends) is followed the way a browser would.
 *
 * @module dsh-omihompage/host/github/transport
 */
import tls from 'node:tls'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isIP } from 'node:net'

const run = promisify(execFile)
const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'

/** Error codes the client can localise; everything else is reported verbatim. */
export const NETWORK_MESSAGES = {
  tls_error: 'GitHub HTTPS certificate verification failed. Check the accelerator certificate or turn the accelerator off.',
  dns_error: 'GitHub could not be resolved. Check DNS or the accelerator host override.',
  timeout: 'GitHub did not answer in time. Check the network or the proxy route.',
  connection_error: 'The GitHub connection was interrupted or the proxy port is unreachable.',
  network_error: 'GitHub is unreachable. Check the network and proxy settings.',
  bad_proxy: 'The GitHub proxy address is invalid. Use an HTTP/HTTPS proxy address.',
}

/**
 * Fold a low-level failure into one of the codes above.
 * @param error - anything thrown by fetch or the agent.
 * @returns an Error carrying `code` and `retryable`.
 */
export function networkFailure(error) {
  if (error && error.code && NETWORK_MESSAGES[error.code]) return error
  const chain = [error, error && error.cause].concat((error && error.cause && error.cause.errors) || [])
  const codes = chain.map((item) => (item && (item.code || item.name)) || '')
  const code = codes.some((c) => /CERT|SELF_SIGNED|TLS|SSL/.test(c)) ? 'tls_error'
    : codes.some((c) => /ENOTFOUND|EAI_AGAIN/.test(c)) ? 'dns_error'
    : codes.some((c) => /TIMEOUT|TimeoutError|ETIMEDOUT/.test(c)) ? 'timeout'
    : codes.some((c) => /ECONN|EHOST|ENET|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT/.test(c)) ? 'connection_error'
    : 'network_error'
  return Object.assign(new Error(NETWORK_MESSAGES[code]), { code, retryable: code !== 'tls_error', cause: error })
}

/** @returns a normalized proxy URL, or undefined when the value is not one. */
function proxyUrl(value) {
  if (!value) return undefined
  try {
    const url = new URL(value.includes('://') ? value : 'http://' + value)
    if (['http:', 'https:'].includes(url.protocol) && url.pathname === '/' && !url.search && !url.hash) return url.href
  } catch { /* not a URL */ }
  return undefined
}

/**
 * Parse the `reg query` output of the Windows Internet Settings key.
 * @param output - the registry listing.
 * @returns `{ http, https, bypass }` for a fixed proxy, or undefined for PAC / off.
 */
export function parseWindowsProxy(output) {
  const fields = Object.fromEntries([...output.matchAll(
    /^\s+(ProxyEnable|ProxyServer|ProxyOverride|AutoConfigURL)[ \t]+REG_\w+[ \t]+([^\r\n]*)/gm,
  )].map(([, name, value]) => [name, value.trim()]))
  if (Number(fields.ProxyEnable) !== 1 || !fields.ProxyServer || fields.AutoConfigURL) return undefined
  const servers = fields.ProxyServer.split(';').map((value) => value.trim()).filter(Boolean)
  const fixed = servers.find((value) => !value.includes('='))
  const perProtocol = Object.fromEntries(servers.flatMap((value) => {
    const assignment = /^(https?)=(.*)$/i.exec(value)
    return assignment ? [[assignment[1].toLowerCase(), assignment[2].trim()]] : []
  }))
  return {
    http: proxyUrl(perProtocol.http ?? fixed),
    https: proxyUrl(perProtocol.https ?? fixed),
    bypass: (fields.ProxyOverride ?? '').split(';').map((value) => value.trim().toLowerCase()).filter(Boolean),
  }
}

/**
 * Apply the Windows bypass list to one target URL.
 * @param settings - the parsed system proxy.
 * @param target - the URL about to be requested.
 * @returns the proxy address to use, or undefined to go direct.
 */
export function windowsProxyFor(settings, target) {
  if (!settings) return undefined
  const url = new URL(target)
  const protocol = url.protocol.slice(0, -1)
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || (isIP(host) === 4 && host.startsWith('127.')) || host === '[::1]') return undefined
  const port = url.port || (protocol === 'https' ? '443' : '80')
  for (const rule of settings.bypass) {
    if (rule === '<local>') {
      if (!host.includes('.') && !host.includes(':')) return undefined
      continue
    }
    const pattern = rule.split('').map((char) => {
      if (char === '*') return '.*'
      if (char === '?') return '.'
      return char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }).join('')
    const match = new RegExp('^' + pattern + '$', 'i')
    const destination = rule.includes('://') ? protocol + '://' + host : host
    if (match.test(destination) || match.test(destination + ':' + port)) return undefined
  }
  return settings[protocol]
}

/** @returns the fixed system proxy, or undefined when it is off, PAC, or unreadable. */
export async function readWindowsProxy() {
  try {
    const { stdout } = await run('reg.exe', ['query', REG_KEY], { timeout: 1500, windowsHide: true })
    return parseWindowsProxy(stdout)
  } catch { return undefined }
}

/**
 * Build the transport.
 * @param options - `{ env, platform, fetchImpl }`; defaults read the process.
 * @returns `{ fetch, close }`; `fetch` has the standard signature plus a
 *   dispatcher chosen per request.
 */
export function createTransport(options = {}) {
  const env = options.env || process.env
  const platform = options.platform || process.platform
  const explicit = env.DSH_GITHUB_PROXY
  const httpProxy = explicit ?? env.http_proxy ?? env.HTTP_PROXY ?? ''
  const httpsProxy = explicit ?? env.https_proxy ?? env.HTTPS_PROXY ?? httpProxy
  for (const address of [httpProxy, httpsProxy]) {
    if (!address) continue
    if (!/^https?:\/\//.test(address)) throw Object.assign(new Error(NETWORK_MESSAGES.bad_proxy), { code: 'bad_proxy' })
    try { new URL(address) } catch { throw Object.assign(new Error(NETWORK_MESSAGES.bad_proxy), { code: 'bad_proxy' }) }
  }
  const ca = [...new Set([
    ...(tls.getCACertificates ? tls.getCACertificates('default') : tls.rootCertificates),
    ...(tls.getCACertificates ? tls.getCACertificates('system') : []),
  ])]
  const agentOptions = { noProxy: env.no_proxy ?? env.NO_PROXY ?? '', connect: { ca, autoSelectFamily: true }, requestTls: { ca }, proxyTls: { ca } }
  const hasEnvProxy = explicit !== undefined || [env.http_proxy, env.HTTP_PROXY, env.https_proxy, env.HTTPS_PROXY].some(Boolean)
  const useSystem = platform === 'win32' && !hasEnvProxy

  let undici = null
  /** Set once the first import attempt has settled, so a missing package is not retried. */
  let undiciAttempted = false
  let dispatcher = null
  let systemAgent = null
  let systemAddress = null
  let systemSnapshot = null
  let snapshotUntil = 0
  let closed = false

  async function load() {
    if (!undiciAttempted) {
      undiciAttempted = true
      try {
        const module = await import('undici')
        if (module && typeof module.fetch === 'function' && typeof module.EnvHttpProxyAgent === 'function') {
          undici = { fetch: module.fetch, EnvHttpProxyAgent: module.EnvHttpProxyAgent }
          dispatcher = new undici.EnvHttpProxyAgent({ httpProxy, httpsProxy, ...agentOptions })
        }
      } catch (error) {
        // The package is an optional accelerator, not a requirement: without it
        // the runtime's own fetch is used and a proxy is followed only when the
        // host was started with NODE_USE_ENV_PROXY.
        void error
      }
    }
    return undici
  }

  async function selectDispatcher(url) {
    const engine = await load()
    if (engine === null) return undefined
    if (!useSystem) return dispatcher
    if (Date.now() >= snapshotUntil) {
      snapshotUntil = Date.now() + 5000
      systemSnapshot = Promise.resolve().then(readWindowsProxy).catch(() => undefined)
    }
    const address = windowsProxyFor(await systemSnapshot, url)
    if (closed || !address) return dispatcher
    if (address !== systemAddress) {
      if (systemAgent) systemAgent.destroy().catch(() => {})
      systemAddress = address
      systemAgent = new undici.EnvHttpProxyAgent({ httpProxy: address, httpsProxy: address, ...agentOptions })
    }
    return systemAgent
  }

  return {
    async fetch(url, init = {}) {
      try {
        const engine = await load()
        if (engine === null) {
          // No undici: the runtime fetch, with no custom dispatcher.
          return await fetch(url, init)
        }
        return await engine.fetch(url, { ...init, dispatcher: await selectDispatcher(url) })
      } catch (error) {
        if (init.signal && init.signal.aborted && init.signal.reason && init.signal.reason.name === 'AbortError') throw init.signal.reason
        throw networkFailure(error)
      }
    },
    async close() {
      closed = true
      await Promise.all([dispatcher && dispatcher.destroy(), systemAgent && systemAgent.destroy()].filter(Boolean))
    },
    /** @returns whether the optional proxy engine was found. */
    get hasProxyEngine() { return undici !== null },
  }
}
