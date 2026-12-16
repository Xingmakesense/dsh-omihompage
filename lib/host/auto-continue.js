/**
 * Auto-continue recovery engine for `dsh-omihompage`.
 *
 * Overrides the official provider retry policy through the documented
 * `agent/request-error` waterfall (`prepend: true`), replaces
 * `payload.retryPolicy` with the resolved policy, and delegates with `next()`.
 * Once the official provider retry budget is spent, adds extra provider-
 * independent continuation rounds up to `maxAttempts` on the same step (zero
 * hidden conversation messages).
 *
 * Configuration is persisted atomically under `<storageRoot>/auto-continue.json`
 * and loaded lazily/asynchronously so plugin startup incurs zero synchronous
 * disk I/O.
 *
 * @module dsh-omihompage/host/auto-continue
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const AUTO_CONTINUE_DEFAULTS = Object.freeze({
  enabled: true,
  providerRetryMaxRetries: 3,
  maxAttempts: 6,
  delayMs: 1_500,
  emitProminentError: true,
  retryableCodes: Object.freeze(['TRANSPORT', 'TIMEOUT', 'RATE_LIMIT', 'SERVER', 'EMPTY_RESPONSE', 'UNKNOWN']),
  blockedCodes: Object.freeze(['AUTH', 'AUTHENTICATION', 'UNAUTHORIZED', 'QUOTA', 'ACCOUNT', 'SIGN_IN', 'SIGNIN', 'BAD_REQUEST', 'INVALID_REQUEST']),
})

const FAILURE_CODE_ALIASES = Object.freeze({
  ECONNRESET: 'TRANSPORT',
  ECONNREFUSED: 'TRANSPORT',
  ENETUNREACH: 'TRANSPORT',
  EAI_AGAIN: 'TRANSPORT',
  ETIMEDOUT: 'TIMEOUT',
  DEADLINE_EXCEEDED: 'TIMEOUT',
  UNAVAILABLE: 'SERVER',
  INTERNAL: 'SERVER',
  RESOURCE_EXHAUSTED: 'RATE_LIMIT',
  PERMISSION_DENIED: 'AUTH',
  INVALID_ARGUMENT: 'BAD_REQUEST',
})

const HTTP_FAILURE_CODES = Object.freeze({
  401: 'AUTH',
  403: 'AUTH',
  408: 'TIMEOUT',
  429: 'RATE_LIMIT',
  500: 'SERVER',
  502: 'SERVER',
  503: 'SERVER',
  504: 'SERVER',
})

/** Explicitly non-recoverable quota wording, independent of provider/model. */
const HARD_QUOTA_RE = /insufficient[ _-]?(?:balance|funds)|quota\s+(?:is\s+)?exhausted|usage\s+limit|free\s+quota|recharge|wallet|余额不足|额度(?:不足|耗尽|已用完)|钱包余额|充值后继续使用/iu

const MAX_TURN_ROUNDS = 512
const MAX_NOTICES = 256
const MAX_RECENT_EVENTS = 40
let writeSeq = 0

function clampInt(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.floor(num)))
}

function normalizeCodeList(value, fallback) {
  if (!Array.isArray(value) || value.length === 0) return [...fallback]
  const seen = new Set()
  const out = []
  for (const item of value) {
    const code = String(item ?? '').trim().toUpperCase()
    if (code && !seen.has(code)) {
      seen.add(code)
      out.push(code)
    }
  }
  return out.length > 0 ? out : [...fallback]
}

/** Normalize raw auto-continue configuration into bounded, safe fields. */
export function normalizeAutoContinueConfig(raw) {
  const src = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    enabled: src.enabled !== false,
    providerRetryMaxRetries: clampInt(src.providerRetryMaxRetries, 0, 10, AUTO_CONTINUE_DEFAULTS.providerRetryMaxRetries),
    maxAttempts: clampInt(src.maxAttempts, 1, 50, AUTO_CONTINUE_DEFAULTS.maxAttempts),
    delayMs: clampInt(src.delayMs, 0, 60_000, AUTO_CONTINUE_DEFAULTS.delayMs),
    emitProminentError: src.emitProminentError !== false,
    retryableCodes: normalizeCodeList(src.retryableCodes, AUTO_CONTINUE_DEFAULTS.retryableCodes),
    blockedCodes: normalizeCodeList(src.blockedCodes, AUTO_CONTINUE_DEFAULTS.blockedCodes),
  }
}

/** Maximum total requests per step: (1 + providerRetryMaxRetries) * (1 + maxAttempts). */
export function maxTotalAttemptsOf(cfg) {
  const c = normalizeAutoContinueConfig(cfg)
  return (1 + c.providerRetryMaxRetries) * (1 + c.maxAttempts)
}

/** Normalize one official `LlmFailure` into a `{ code, message }` pair. */
export function classifyContinueFailure(error) {
  const failure = error && typeof error === 'object' && error.failure && typeof error.failure === 'object'
    ? error.failure
    : error
  const rawCode = failure && typeof failure === 'object' && 'code' in failure ? failure.code : undefined
  const rawMessage = failure && typeof failure === 'object' && 'message' in failure
    ? failure.message
    : failure === undefined || failure === null
      ? '(无详情)'
      : String(failure)
  const message = typeof rawMessage === 'string' && rawMessage.trim() ? rawMessage : '(无详情)'
  const textCode = String(rawCode || 'UNKNOWN').toUpperCase()
  let code = FAILURE_CODE_ALIASES[textCode] ?? HTTP_FAILURE_CODES[textCode] ?? textCode
  if (HARD_QUOTA_RE.test(message)) code = 'QUOTA'
  return { code, message }
}

/**
 * Build the official `ResolvedRetryPolicy` that overrides the provider policy.
 * The tiny `round * 1e-9` jitter delta keeps each extra continuation round's
 * fingerprint distinct so the official retry executor grants a fresh provider
 * budget per round.
 */
export function resolveRetryPolicy(cfg, incoming, round = 0) {
  const blocked = new Set(cfg.blockedCodes)
  const retryableCodes = [...new Set(cfg.retryableCodes.map((code) => String(code).toUpperCase()))]
    .filter((code) => !blocked.has(code))
  const fallback = incoming && typeof incoming === 'object' ? incoming : {}
  const baseJitter = Number.isFinite(fallback.jitterRatio) ? fallback.jitterRatio : 0.1
  return {
    mode: 'normal',
    maxRetries: cfg.providerRetryMaxRetries,
    retryableCodes,
    initialDelayMs: cfg.delayMs,
    maxDelayMs: Math.max(cfg.delayMs, Number.isFinite(fallback.maxDelayMs) ? fallback.maxDelayMs : 10_000),
    jitterRatio: baseJitter + round * 1e-9,
  }
}

async function writeAtomicJson(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true })
  const text = JSON.stringify(value, null, 2)
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${++writeSeq}.tmp`
  try {
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, filePath)
  } catch (error) {
    try { await unlink(tmp) } catch { /* ignore */ }
    throw error
  }
}

/**
 * Create and mount the auto-continue engine on a DSH Host context.
 *
 * @param {object} options
 * @param {object} options.ctx - Host Cordis context
 * @param {() => string} options.storageRoot - Plugin storage directory resolver
 * @param {object} [options.initialConfig] - Optional initial config defaults
 */
export function createAutoContinue({ ctx, storageRoot, initialConfig } = {}) {
  let config = normalizeAutoContinueConfig(initialConfig)
  let loaded = false
  let loadPromise = null
  let savedSignature = null
  let noticeSeq = 0
  let disposed = false

  const turnRounds = new Map()
  const notices = new Map()
  const recentEvents = []
  const stats = { providerRetries: 0, extraContinuations: 0, halted: 0, blocked: 0 }

  const configPath = () => {
    const root = typeof storageRoot === 'function' ? storageRoot() : ''
    return root ? join(root, 'auto-continue.json') : ''
  }

  async function ensureLoaded() {
    if (loaded) return config
    if (loadPromise !== null) return loadPromise
    loadPromise = (async () => {
      const file = configPath()
      if (file) {
        try {
          const text = await readFile(file, 'utf8')
          const parsed = JSON.parse(text)
          config = normalizeAutoContinueConfig(parsed)
          savedSignature = JSON.stringify(config)
        } catch {
          // Missing or invalid file: keep defaults without writing on startup.
        }
      }
      loaded = true
      return config
    })().finally(() => {
      loadPromise = null
    })
    return loadPromise
  }

  // Kick off one non-blocking async read off the startup critical path so
  // saved preferences are already warm before the first LLM error occurs.
  queueMicrotask(() => {
    if (!disposed) void ensureLoaded()
  })

  const pruneNotices = () => {
    const now = Date.now()
    for (const [id, notice] of notices) {
      if (notice.expiresAt !== null && notice.expiresAt <= now) notices.delete(id)
    }
  }

  const recordRecent = (entry) => {
    recentEvents.unshift(entry)
    if (recentEvents.length > MAX_RECENT_EVENTS) recentEvents.length = MAX_RECENT_EVENTS
  }

  const publish = (sessionId, kind, details) => {
    if (!sessionId) return
    const at = Date.now()
    const entry = {
      id: 'omiac-' + String(++noticeSeq),
      sessionId: String(sessionId),
      kind,
      at,
      expiresAt: kind === 'retry' ? at + 12_000 : at + 120_000,
      ...details,
    }
    notices.set(String(sessionId), entry)
    if (notices.size > MAX_NOTICES) notices.delete(notices.keys().next().value)
    recordRecent({
      id: entry.id,
      sessionId: entry.sessionId,
      kind: entry.kind,
      phase: entry.phase || null,
      attempt: entry.attempt ?? null,
      max: entry.max ?? null,
      code: entry.code || 'UNKNOWN',
      detail: entry.detail || '',
      at: entry.at,
    })
  }

  const cancellableDelay = (delayMs, signal) => {
    if (delayMs <= 0) return Promise.resolve(!signal?.aborted)
    if (!signal) {
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, delayMs)
        timer.unref?.()
      })
    }
    if (signal.aborted) return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort)
        resolve(true)
      }, delayMs)
      timer.unref?.()
      function onAbort() {
        clearTimeout(timer)
        resolve(false)
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  const sessionIdOf = (agent) => agent?.session?.id ?? agent?.id ?? null

  const recover = async (payload, next) => {
    if (!payload || typeof payload !== 'object' || typeof next !== 'function') return next?.()
    const cfg = await ensureLoaded()
    if (!cfg.enabled) return next()

    const agent = payload.agent
    const sessionId = sessionIdOf(agent)
    const turnKey = sessionId === null
      ? null
      : `${sessionId}:${Number.isSafeInteger(payload.turn) ? payload.turn : '?'}`
    const roundEntry = turnKey === null ? { round: 0 } : (turnRounds.get(turnKey) ?? { round: 0 })

    payload.retryPolicy = resolveRetryPolicy(cfg, payload.retryPolicy, roundEntry.round)
    const downstream = await next()
    if (downstream && downstream.kind === 'retry') return downstream
    if (payload.signal?.aborted) return downstream
    const failure = payload.failure
    if (!failure || !agent || sessionId === null || turnKey === null) return downstream

    const classified = classifyContinueFailure(failure)
    if (cfg.blockedCodes.includes(classified.code) || !cfg.retryableCodes.includes(classified.code)) {
      return downstream
    }

    if (roundEntry.round >= cfg.maxAttempts) {
      if (!roundEntry.halted) {
        roundEntry.halted = true
        turnRounds.set(turnKey, roundEntry)
        stats.halted += 1
        if (cfg.emitProminentError) {
          publish(sessionId, 'halt', {
            phase: 'extra',
            attempt: roundEntry.round,
            max: cfg.maxAttempts,
            code: classified.code,
            detail: classified.message.slice(0, 300),
          })
        }
      }
      return downstream
    }

    roundEntry.round += 1
    turnRounds.set(turnKey, roundEntry)
    if (turnRounds.size > MAX_TURN_ROUNDS) turnRounds.delete(turnRounds.keys().next().value)
    stats.extraContinuations += 1
    if (cfg.emitProminentError) {
      publish(sessionId, 'retry', {
        phase: 'extra',
        attempt: roundEntry.round,
        max: cfg.maxAttempts,
        code: classified.code,
        detail: classified.message.slice(0, 300),
      })
    }
    if (!await cancellableDelay(cfg.delayMs, payload.signal)) return downstream
    if (payload.signal?.aborted) return downstream
    return { kind: 'retry' }
  }

  const disposers = []
  if (ctx && typeof ctx.on === 'function') {
    const d1 = ctx.on('agent/request-error', recover, { prepend: true })
    const d2 = ctx.on('session/event', (session, event) => {
      if (!session || !event) return
      const prefix = String(session.id) + ':'
      if (event.type === 'turn/start' || event.type === 'turn/end') {
        for (const key of turnRounds.keys()) {
          if (key.startsWith(prefix)) turnRounds.delete(key)
        }
      }
      if (event.type !== 'llm/retry' && event.type !== 'turn/end') return
      const cfg = config
      if (!cfg.enabled) return
      if (event.type === 'llm/retry') {
        const data = event.data
        if (!data || !data.failure) return
        stats.providerRetries += 1
        if (!cfg.emitProminentError) return
        const failure = classifyContinueFailure(data.failure)
        publish(session.id, 'retry', {
          phase: 'provider',
          attempt: data.retry,
          max: data.maxRetries,
          code: failure.code,
          detail: failure.message.slice(0, 300),
        })
        return
      }
      if (event.type !== 'turn/end' || event.data?.reason?.kind !== 'error') return
      const failure = classifyContinueFailure(event.data.reason.error)
      if (!cfg.blockedCodes.includes(failure.code) && cfg.retryableCodes.includes(failure.code)) return
      stats.blocked += 1
      if (!cfg.emitProminentError) return
      publish(session.id, 'blocked', {
        code: failure.code,
        detail: failure.message.slice(0, 300),
        max: cfg.providerRetryMaxRetries,
      })
    })
    const d3 = ctx.on('agent/disposed', ({ agent } = {}) => {
      const sessionId = sessionIdOf(agent)
      if (sessionId === null) return
      const prefix = String(sessionId) + ':'
      for (const key of turnRounds.keys()) {
        if (key.startsWith(prefix)) turnRounds.delete(key)
      }
      notices.delete(String(sessionId))
    })
    for (const d of [d1, d2, d3]) {
      if (typeof d === 'function') disposers.push(d)
    }
  }

  function snapshot() {
    pruneNotices()
    return {
      config: { ...config, retryableCodes: [...config.retryableCodes], blockedCodes: [...config.blockedCodes] },
      maxTotalAttempts: maxTotalAttemptsOf(config),
      activeNotices: [...notices.values()].map((n) => ({ ...n })),
      recentEvents: recentEvents.map((e) => ({ ...e })),
      stats: { ...stats },
    }
  }

  async function state() {
    await ensureLoaded()
    return snapshot()
  }

  async function save(patch) {
    await ensureLoaded()
    const input = patch !== null && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
    const merged = input.reset === true
      ? normalizeAutoContinueConfig(AUTO_CONTINUE_DEFAULTS)
      : normalizeAutoContinueConfig({ ...config, ...input })
    config = merged
    const sig = JSON.stringify(config)
    const file = configPath()
    if (file && sig !== savedSignature) {
      await writeAtomicJson(file, config)
      savedSignature = sig
    }
    return snapshot()
  }

  async function dismiss(options) {
    await ensureLoaded()
    const input = options !== null && typeof options === 'object' ? options : {}
    if (input.clearAll === true) {
      notices.clear()
    } else if (typeof input.id === 'string' && input.id) {
      for (const [key, value] of notices) {
        if (value.id === input.id) notices.delete(key)
      }
    } else if (typeof input.sessionId === 'string' && input.sessionId) {
      notices.delete(input.sessionId)
    }
    return snapshot()
  }

  function dispose() {
    if (disposed) return
    disposed = true
    for (const fn of disposers) {
      try { fn() } catch { /* ignore */ }
    }
    disposers.length = 0
    turnRounds.clear()
    notices.clear()
    recentEvents.length = 0
  }

  if (ctx && typeof ctx.effect === 'function') {
    ctx.effect(() => () => dispose(), 'dsh-omihompage: auto-continue')
  }

  return { state, save, dismiss, dispose }
}
