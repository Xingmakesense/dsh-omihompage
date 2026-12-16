/**
 * Lazy diagnostics coordinator for dsh-omihompage.
 *
 * Zero startup cost:
 *  - does NOT install the session projection at plugin startup; installs it
 *    only on the first `overview()` request (single-flight, with timeout and
 *    retry cooldown);
 *  - caches per-session projection snapshots keyed by `(session.id, session.seq)`
 *    in a bounded Map so repeated refreshes never refold unchanged sessions;
 *  - observes `session/event` for `llm/retry` and `turn/end` error failures in
 *    a bounded Map (cap 200), cleaned up on dispose;
 *  - exposes session diagnosis, atomic repair, and read-only session details
 *    under the `dsh-omihompage` namespace.
 *
 * @module dsh-omihompage/host/diagnostics
 */
import { messageOf, service } from './context.js'
import {
  PROJECTION_KEY, RANGES, STATE_VERSION,
  buildDiagnosticsSummary, initialState, reduceEvent, viewOf,
} from './diagnostics-engine.js'
import { diagnoseSession, repairSession, sessionDetails } from './diagnostics-repair.js'

export { PROJECTION_KEY, RANGES, STATE_VERSION }

const DEFAULT_LIMIT = 300
const MAX_LIMIT = 500
const MAX_SNAPSHOT_CACHE = 500
const MAX_MODEL_FAILURES = 200
const INSTALL_TIMEOUT_MS = 15_000
const INSTALL_RETRY_MS = 5_000

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

const stateSchema = {
  parse(value) {
    if (!isRecord(value) || value.version !== STATE_VERSION || typeof value.sessionId !== 'string') {
      throw new TypeError(PROJECTION_KEY + ' state must be version ' + STATE_VERSION + ' with a sessionId')
    }
    if (!isRecord(value.totals) || !Array.isArray(value.models) || !Array.isArray(value.days) || !isRecord(value.surface)) {
      throw new TypeError(PROJECTION_KEY + ' state is missing totals/models/days/surface')
    }
    return value
  },
}

const viewSchema = {
  parse(value) {
    if (!isRecord(value) || value.version !== STATE_VERSION || typeof value.sessionId !== 'string') {
      throw new TypeError(PROJECTION_KEY + ' view must be version ' + STATE_VERSION + ' with a sessionId')
    }
    if (!isRecord(value.totals) || !Array.isArray(value.models) || !Array.isArray(value.days)) {
      throw new TypeError(PROJECTION_KEY + ' view is missing totals/models/days')
    }
    for (const key of ['findings', 'requests', 'toolStats', 'skillStats', 'turns']) {
      if (!Array.isArray(value[key])) throw new TypeError(PROJECTION_KEY + ' view is missing ' + key)
    }
    return value
  },
}

/** Build the replayable projection definition owned by dsh-omihompage. */
export function createProjectionDefinition() {
  return {
    key: PROJECTION_KEY,
    stateVersion: STATE_VERSION,
    stateSchema,
    init: (header, inherited) => initialState(header, inherited),
    apply: (state, event) => reduceEvent(state, event),
    wire: { viewSchema, view: (state) => viewOf(state) },
  }
}

function readLimit(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_LIMIT
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_LIMIT
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(n)))
}

function listLiveSessions(scope) {
  const sessions = scope?.sessions
  if (typeof sessions?.list !== 'function') return []
  try {
    const listed = sessions.list()
    return Array.isArray(listed) ? listed.filter((s) => s !== null && typeof s?.id === 'string') : []
  } catch {
    return []
  }
}

function cacheableSnapshot(entry, session) {
  if (entry === undefined) return null
  if (!Number.isSafeInteger(session.seq) || entry.seq !== session.seq) return null
  if (!isRecord(entry.value) || entry.value.version !== STATE_VERSION || entry.value.sessionId !== session.id) return null
  return entry.value
}

function scanSessions(scope, { sessionId = null, limit = DEFAULT_LIMIT, cache = null } = {}) {
  const all = listLiveSessions(scope)
  let candidates = all
  if (typeof sessionId === 'string' && sessionId.length > 0) {
    candidates = all.filter((s) => s.id === sessionId)
  } else {
    candidates = all.filter((s) => s.seq > 0 && s.header?.origin !== 'subagent')
  }
  const picked = candidates.slice(0, limit)
  const rows = picked.map((session) => {
    const base = {
      sessionId: session.id,
      value: null,
      error: '',
      updatedAt: Number.isFinite(session.header?.createdAt) ? session.header.createdAt : 0,
      cwd: typeof session.header?.cwd === 'string' && session.header.cwd ? session.header.cwd : null,
    }
    try {
      let candidate = cache === null ? null : cacheableSnapshot(cache.get(session.id), session)
      if (candidate === null) {
        const snapshot = scope.sessionProjections.getProjections(session, [PROJECTION_KEY])
        if (snapshot && (Object.hasOwn(snapshot, 'error') || snapshot.meta?.[PROJECTION_KEY]?.error === true)) {
          throw Object.hasOwn(snapshot, 'error')
            ? snapshot.error
            : new Error(PROJECTION_KEY + ' projection stopped before the session log end')
        }
        candidate = snapshot?.values?.[PROJECTION_KEY] ?? null
        if (
          candidate !== null && candidate !== undefined
          && candidate.version === STATE_VERSION && candidate.sessionId === session.id
          && Number.isSafeInteger(session.seq)
        ) {
          cache?.set(session.id, { seq: session.seq, value: candidate })
        }
      }
      if (candidate === null || candidate === undefined) {
        return { ...base, error: 'projection_empty' }
      }
      if (candidate.version !== STATE_VERSION || candidate.sessionId !== session.id) {
        return { ...base, error: 'projection_mismatch' }
      }
      return {
        ...base,
        value: candidate,
        updatedAt: Number.isFinite(candidate.updatedAt) && candidate.updatedAt > 0 ? candidate.updatedAt : base.updatedAt,
        cwd: typeof candidate.cwd === 'string' && candidate.cwd ? candidate.cwd : base.cwd,
      }
    } catch (error) {
      return { ...base, error: messageOf(error) }
    }
  })

  if (cache !== null && cache.size > MAX_SNAPSHOT_CACHE) {
    const live = new Set(all.map((s) => s.id))
    for (const id of cache.keys()) {
      if (!live.has(id)) cache.delete(id)
    }
    while (cache.size > MAX_SNAPSHOT_CACHE) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  }
  return { rows, total: all.length, selected: picked.length }
}

/**
 * Create the host-side diagnostics service for dsh-omihompage.
 * @param {object} ctx - Cordis plugin context.
 */
export function createDiagnostics(ctx) {
  const warn = (message) => {
    try { ctx?.logger?.warn?.('dsh-omihompage: ' + message) } catch { /* ignore logger failures */ }
  }

  let attempt = null
  let installed = null
  let retryAfter = 0
  let registrationPending = false
  let disposed = false
  let stopInstalledFork = null
  const snapshotCache = new Map()
  const modelFailures = new Map()
  let failureSeq = 0

  // Lightweight event observer for model retry/error failures (bounded, zero I/O).
  let disposeFailureListener = null
  try {
    if (typeof ctx?.on === 'function') {
      const off = ctx.on('session/event', (session, event) => {
        if (disposed || !session || typeof session.id !== 'string' || !event) return
        let failure = null
        let kind = 'halt'
        if (event.type === 'llm/retry' && event.data?.failure) {
          failure = event.data.failure
          kind = 'retry'
        } else if (event.type === 'turn/end' && event.data?.reason?.kind === 'error') {
          failure = event.data.reason.error
          kind = 'halt'
        }
        if (failure === null || failure === undefined) return
        const code = String(failure?.code ?? 'UNKNOWN').toUpperCase()
        const detail = String(failure?.message ?? failure ?? '').slice(0, 300)
        modelFailures.delete(session.id)
        modelFailures.set(session.id, {
          id: 'mf-' + Date.now().toString(36) + '-' + (++failureSeq).toString(36) + '-' + code,
          sessionId: session.id,
          kind,
          code,
          detail,
          at: Number.isFinite(event.time) ? event.time : Date.now(),
        })
        if (modelFailures.size > MAX_MODEL_FAILURES) {
          modelFailures.delete(modelFailures.keys().next().value)
        }
      })
      if (typeof off === 'function') disposeFailureListener = off
    }
  } catch (error) {
    warn('diagnostics failure observation skipped: ' + messageOf(error))
  }

  const registerProjection = () => {
    const registry = service(ctx, 'sessionProjections')
    const sessions = service(ctx, 'sessions')
    if (registry === undefined || sessions === undefined) {
      return Promise.resolve(null)
    }
    // Support direct-service hosts without ctx.inject as well as Cordis hosts.
    if (typeof ctx?.inject !== 'function') {
      try {
        registrationPending = true
        return Promise.resolve(registry.register(createProjectionDefinition())).then(
          () => {
            registrationPending = false
            return { sessionProjections: registry, sessions }
          },
          (error) => {
            registrationPending = false
            warn('diagnostics projection registration failed: ' + messageOf(error))
            return null
          },
        )
      } catch (error) {
        registrationPending = false
        warn('diagnostics projection registration failed: ' + messageOf(error))
        return Promise.resolve(null)
      }
    }

    return new Promise((resolve) => {
      let settled = false
      let stopFork = null
      let callbackFired = false
      const finish = (scope, disposeFork = false) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (disposeFork && typeof stopFork === 'function') {
          try { stopFork() } catch { /* ignore */ }
        }
        resolve(scope)
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        if (!callbackFired && typeof stopFork === 'function') {
          try { stopFork() } catch { /* ignore */ }
        }
        resolve(null)
      }, INSTALL_TIMEOUT_MS)
      timer.unref?.()

      try {
        stopFork = ctx.inject(['sessionProjections', 'sessions'], (scope) => {
          callbackFired = true
          let registration
          try {
            registration = scope.sessionProjections.register(createProjectionDefinition())
          } catch (error) {
            warn('diagnostics projection registration failed: ' + messageOf(error))
            finish(null, true)
            return
          }
          registrationPending = true
          Promise.resolve(registration).then(
            () => {
              registrationPending = false
              stopInstalledFork = typeof stopFork === 'function' ? stopFork : null
              if (settled) installed = scope
              else finish(scope)
            },
            (error) => {
              registrationPending = false
              warn('diagnostics projection registration failed: ' + messageOf(error))
              finish(null, true)
            },
          )
        })
      } catch (error) {
        warn('diagnostics projection could not be injected: ' + messageOf(error))
        finish(null, true)
      }
    })
  }

  const ensureProjection = () => {
    if (disposed) return Promise.resolve(null)
    if (installed !== null) return Promise.resolve(installed)
    if (registrationPending) return Promise.resolve(null)
    if (attempt !== null) return attempt
    if (Date.now() < retryAfter) return Promise.resolve(null)
    attempt = registerProjection().then((scope) => {
      attempt = null
      if (scope === null) {
        retryAfter = Date.now() + INSTALL_RETRY_MS
        return null
      }
      installed = scope
      return scope
    })
    return attempt
  }

  return {
    /**
     * Read diagnostics overview: error sessions, aggregated tool errors,
     * observed model failures, and repeated-failure findings.
     */
    async overview(options) {
      const input = isRecord(options) ? options : {}
      const range = RANGES.includes(String(input.range)) ? String(input.range) : '30'
      const sessionId = typeof input.sessionId === 'string' && input.sessionId.trim() ? input.sessionId.trim() : null
      const limit = readLimit(input.limit)
      const failures = [...modelFailures.values()].sort((a, b) => b.at - a.at).slice(0, 20)

      const scope = await ensureProjection()
      if (scope === null) {
        const now = Date.now()
        return {
          projectionAvailable: false,
          range,
          generatedAt: now,
          totalSessions: 0,
          validSessions: 0,
          totals: { errorSessions: 0, toolErrors: 0, retries: 0, findings: 0, modelFailures: failures.length },
          errorSessions: [],
          toolErrors: [],
          findings: [],
          failures,
        }
      }

      const scanned = scanSessions(scope, { sessionId, limit, cache: snapshotCache })
      const summary = buildDiagnosticsSummary(scanned.rows, { now: Date.now(), range, total: scanned.total })
      return {
        projectionAvailable: true,
        ...summary,
        totals: { ...summary.totals, modelFailures: failures.length },
        failures,
      }
    },

    /** Diagnose one session and compute an atomic repair token when applicable. */
    async diagnose(options) {
      return diagnoseSession(ctx, isRecord(options) ? options : {})
    },

    /** Execute a verified repair for one session. */
    async repair(options) {
      return repairSession(ctx, isRecord(options) ? options : {})
    },

    /** Return read-only turn count and artifact basename for one or more sessions. */
    async details(options) {
      return sessionDetails(ctx, isRecord(options) ? options : {})
    },

    /** Release listeners, caches and any installed projection fork. */
    dispose() {
      disposed = true
      if (typeof disposeFailureListener === 'function') {
        try { disposeFailureListener() } catch { /* ignore */ }
        disposeFailureListener = null
      }
      if (typeof stopInstalledFork === 'function') {
        try { stopInstalledFork() } catch { /* ignore */ }
        stopInstalledFork = null
      }
      installed = null
      snapshotCache.clear()
      modelFailures.clear()
    },
  }
}
