/**
 * The proxy/TLS facts of this process environment that the network card shows,
 * with proxy userinfo masked separately from the raw value.
 *
 * @module dsh-omihompage/host/environment
 */
import { dshHome, storageRoot } from './storage.js'


const PROXY_KEYS = [
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'FTP_PROXY', 'SOCKS_PROXY', 'NPM_CONFIG_PROXY', 'NPM_CONFIG_HTTPS_PROXY', 'NPM_CONFIG_NOPROXY',
]

const TLS_KEYS = ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE']

/**
 * Strip `user:pass@` out of a proxy URL, keeping the shape readable.
 * @param value - raw environment value.
 * @returns the value with any userinfo replaced by `***`.
 */
export function maskProxy(value) {
  return String(value).replace(/(\w+:\/\/)[^/@\s]*@/g, '$1***@')
}

/**
 * Describe one proxy URL without discarding what makes it usable.
 * @param value - raw environment value.
 * @returns parsed fields plus the masked and raw spellings.
 */
export function describeProxy(value) {
  const raw = String(value)
  const masked = maskProxy(raw)
  let protocol = null
  let host = null
  let port = null
  let hasAuth = /\/\/[^/@\s]*@/.test(raw)
  if (raw === '' ) return { raw: raw, masked: masked, protocol: null, host: null, port: null, hasAuth: false, empty: true }
  try {
    const parsed = new URL(raw.includes('://') ? raw : 'http://' + raw)
    protocol = parsed.protocol.replace(':', '')
    host = parsed.hostname
    port = parsed.port === '' ? null : Number(parsed.port)
  } catch {
    const match = /^([\w+.-]+):\/\/(?:[^/@]*@)?([^:/?#]+)(?::(\d+))?/.exec(raw)
    if (match) {
      protocol = match[1]
      host = match[2]
      port = match[3] === undefined ? null : Number(match[3])
    }
  }
  return { raw: raw, masked: masked, protocol: protocol, host: host, port: port, hasAuth: hasAuth, empty: false }
}

/** @returns the environment document the network card renders. */
export function environment() {
  const env = process.env || {}
  const proxies = []
  for (const canonical of PROXY_KEYS) {
    const spellings = [canonical, canonical.toLowerCase()]
    const present = spellings.filter((key) => env[key] !== undefined && String(env[key]).trim() !== '')
    if (present.length === 0) continue
    const primary = present.includes(canonical) ? canonical : present[0]
    const detail = describeProxy(env[primary])
    proxies.push(Object.assign({
      name: canonical,
      kind: canonical === 'NO_PROXY' || canonical.endsWith('NOPROXY') ? 'bypass' : 'proxy',
      spellings: present,
    }, detail))
  }
  const tls = TLS_KEYS
    .filter((key) => env[key] !== undefined && String(env[key]).trim() !== '')
    .map((key) => ({ name: key, value: String(env[key]) }))
  return {
    capturedAt: Date.now(),
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    pid: process.pid,
    cwd: process.cwd(),
    dshHome: dshHome(),
    storage: storageRoot(),
    proxyCount: proxies.filter((entry) => entry.kind === 'proxy').length,
    proxies: proxies,
    tls: tls,
    // Anything else that routes traffic through a middlebox, so a "direct"
    // verdict is not claimed while one of these is set.
    redirectors: ['GIT_PROXY_COMMAND', 'DOCKER_HTTP_PROXY'].filter((key) => env[key] !== undefined && String(env[key]).trim() !== '')
      .map((key) => ({ name: key, value: maskProxy(env[key]) })),
  }
}
