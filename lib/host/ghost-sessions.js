/**
 * Ghost & empty session scanner and safe cleaner for `dsh-omihompage`.
 *
 * Splits statistics cleanly into:
 *   - `root`: root conversations that only contain initialization events (no user/assistant content)
 *   - `subagent`: unreferenced orphan ("ghost") subagent child sessions
 *
 * When `workspaceRegistry.previewEmptySessions` / `deleteEmptySessions` is
 * present (e.g. alongside `dsh-cockpit`), deletion delegates to it so archive
 * bookkeeping and projection caches stay consistent. When absent, runs
 * standalone over DSH's official `sessionPersistence` / `sessions` / `agents`
 * / `sessionController` services with the same conservative safety rules.
 *
 * Zero work happens at startup; scans run strictly on demand with a short TTL
 * cache and single-flight deduplication.
 *
 * @module dsh-omihompage/host/ghost-sessions
 */
import { service } from './context.js'

export const EMPTY_SESSION_INITIALIZATION_EVENTS = new Set([
  'agent-preset/selected',
  'model/selection',
  'permission/preset',
  'sandbox/mode',
  'approval/policy',
  'subagent/model-selection-policy',
  'session/end-seed',
])

export function hasOnlyInitializationEvents(events) {
  return Array.isArray(events) && !events.some((event) => !EMPTY_SESSION_INITIALIZATION_EVENTS.has(event?.type))
}

export function emptySessionPrescreen({ live, header, summary }) {
  if (header?.origin === 'subagent' || header?.parentSession || header?.isSeeded) return 'lineage'
  if (summary?.running === true) return live ? 'live' : 'not-blank-summary'
  return null
}

async function readSessionEvents(persistence, sessionId) {
  if (!persistence) throw new Error('sessionPersistence unavailable')
  if (typeof persistence.readFrom === 'function') {
    const out = await persistence.readFrom(sessionId, 0)
    return {
      events: Array.isArray(out?.events) ? out.events : [],
      inheritedEventCount: Number(out?.inheritedEventCount) || 0,
    }
  }
  if (typeof persistence.open === 'function') {
    const handle = await persistence.open(sessionId, 'read')
    try {
      const read = await handle.read(0)
      return {
        events: Array.isArray(read?.events) ? read.events : [],
        inheritedEventCount: Number(handle.inheritedEventCount) || 0,
      }
    } finally {
      await handle.close?.()
    }
  }
  throw new Error('sessionPersistence has no readable method')
}

async function listHeaders(ctx) {
  const persistence = service(ctx, 'sessionPersistence')
  if (persistence && typeof persistence.list === 'function') {
    try {
      const raw = await persistence.list()
      if (Array.isArray(raw)) return raw
      if (Array.isArray(raw?.items)) return raw.items
    } catch { /* fall through */ }
  }
  const sessions = service(ctx, 'sessions')
  if (sessions && typeof sessions.list === 'function') {
    try {
      const raw = await sessions.list()
      if (Array.isArray(raw)) return raw
    } catch { /* fall through */ }
  }
  return null
}

async function listSummaries(ctx) {
  const controller = service(ctx, 'sessionController')
  if (!controller || typeof controller.list !== 'function') return null
  try {
    const res = await controller.list({})
    const rows = res?.items ?? res?.value?.items ?? []
    return new Map(rows.map((item) => [item.sessionId ?? item.id, item]))
  } catch {
    return null
  }
}

async function collectReferencedSubagents(persistence, headers) {
  const referenced = new Set()
  for (const header of headers) {
    let source
    try {
      source = await readSessionEvents(persistence, header.id)
    } catch {
      // Conservative safety: if any parent log is unreadable, abort the
      // subagent ghost sweep so live children are never misclassified.
      return null
    }
    for (const ev of source.events) {
      if (ev?.type !== 'subagent/catalog') continue
      const data = ev.data ?? {}
      if (data.removed === true || data.mode === 'removed') continue
      if (typeof data.childId === 'string' && data.childId) referenced.add(data.childId)
    }
  }
  return referenced
}

function buildSplitPreview({ source, scannedAt, rootTotal, subagentTotal, rootItems, subagentItems, skipped }) {
  const rootProtected = Math.max(0, rootTotal - rootItems.length)
  const subagentProtected = Math.max(0, subagentTotal - subagentItems.length)
  return {
    scannedAt,
    source,
    root: {
      total: rootTotal,
      candidates: rootItems.length,
      protected: rootProtected,
      items: rootItems,
    },
    subagent: {
      total: subagentTotal,
      candidates: subagentItems.length,
      protected: subagentProtected,
      items: subagentItems,
    },
    totals: {
      total: rootTotal + subagentTotal,
      candidates: rootItems.length + subagentItems.length,
      protected: rootProtected + subagentProtected,
    },
    skipped,
  }
}

function headerSummaryMeta(header, summaries) {
  const s = summaries?.get(header?.id)
  return {
    createdAt: header?.createdAt ?? s?.createdAt ?? null,
    title: s?.displayTitle || s?.title || header?.title || '',
  }
}

/**
 * Create the ghost & empty session cleaner service.
 * @param {{ ctx: object, cacheTtlMs?: number }} options
 */
export function createGhostSessions({ ctx, cacheTtlMs = 20_000 } = {}) {
  let cached = null
  let inflight = null
  let deleteQueue = Promise.resolve()

  async function scanFresh() {
    const scannedAt = Date.now()
    const registry = service(ctx, 'workspaceRegistry')
    const headers = await listHeaders(ctx)
    const summaries = await listSummaries(ctx)

    // Index header metadata by sessionId for accurate root vs subagent totals
    const headerById = new Map()
    let rootTotal = 0
    let subagentTotal = 0
    if (Array.isArray(headers)) {
      for (const h of headers) {
        if (!h || typeof h.id !== 'string') continue
        headerById.set(h.id, h)
        if (h.origin === 'subagent') subagentTotal += 1
        else rootTotal += 1
      }
    }

    // Preferred path: reuse workspaceRegistry.previewEmptySessions when present
    if (registry && typeof registry.previewEmptySessions === 'function') {
      const raw = await registry.previewEmptySessions()
      const items = Array.isArray(raw?.items) ? raw.items : []
      const rawSkipped = Array.isArray(raw?.skipped) ? raw.skipped : []

      const rootItems = []
      const subagentItems = []
      for (const item of items) {
        const sid = String(item?.sessionId || '')
        if (!sid) continue
        const hdr = headerById.get(sid)
        const isSub = item.kind === 'ghost' || hdr?.origin === 'subagent'
        const meta = headerSummaryMeta(hdr ?? { id: sid }, summaries)
        const entry = {
          sessionId: sid,
          archived: Boolean(item.archived),
          kind: isSub ? 'ghost' : 'empty',
          scope: isSub ? 'subagent' : 'root',
          createdAt: meta.createdAt,
          title: meta.title,
        }
        if (isSub) subagentItems.push(entry)
        else rootItems.push(entry)
      }

      const skipped = rawSkipped.map((entry) => {
        const sid = String(entry?.sessionId || '')
        const hdr = headerById.get(sid)
        const scope = hdr?.origin === 'subagent' || entry?.reason === 'referenced' || entry?.reason === 'reference-unreadable'
          ? 'subagent'
          : 'root'
        return { sessionId: sid, scope, reason: String(entry?.reason || 'protected') }
      })

      // If persistence headers were unavailable, derive totals from items + skipped
      if (!Array.isArray(headers)) {
        rootTotal = rootItems.length + skipped.filter((s) => s.scope === 'root').length
        subagentTotal = subagentItems.length + skipped.filter((s) => s.scope === 'subagent').length
      }

      return buildSplitPreview({
        source: 'workspaceRegistry',
        scannedAt,
        rootTotal,
        subagentTotal,
        rootItems,
        subagentItems,
        skipped,
      })
    }

    // Standalone path: inspect directly via sessionPersistence
    const persistence = service(ctx, 'sessionPersistence')
    if (!persistence || !Array.isArray(headers)) {
      return buildSplitPreview({
        source: 'unavailable',
        scannedAt,
        rootTotal: 0,
        subagentTotal: 0,
        rootItems: [],
        subagentItems: [],
        skipped: [],
      })
    }

    const sessions = service(ctx, 'sessions')
    const agents = service(ctx, 'agents')
    const hasSubagent = subagentTotal > 0
    const referenced = hasSubagent ? await collectReferencedSubagents(persistence, headers) : null

    const rootItems = []
    const subagentItems = []
    const skipped = []

    for (const header of headers) {
      if (!header || typeof header.id !== 'string') continue
      const sid = header.id
      const liveSession = sessions?.get?.(sid)
      const live = Boolean(liveSession || agents?.get?.(sid))
      const summary = summaries?.get(sid)
      const meta = headerSummaryMeta(header, summaries)

      if (header.origin === 'subagent') {
        if (header.isSeeded) {
          skipped.push({ sessionId: sid, scope: 'subagent', reason: 'lineage' })
          continue
        }
        if (referenced === null) {
          skipped.push({ sessionId: sid, scope: 'subagent', reason: 'reference-unreadable' })
          continue
        }
        if (referenced.has(sid)) {
          skipped.push({ sessionId: sid, scope: 'subagent', reason: 'referenced' })
          continue
        }
        if (live) {
          skipped.push({ sessionId: sid, scope: 'subagent', reason: 'live' })
          continue
        }
        if (summary?.running === true) {
          skipped.push({ sessionId: sid, scope: 'subagent', reason: 'running' })
          continue
        }
        subagentItems.push({
          sessionId: sid,
          archived: false,
          kind: 'ghost',
          scope: 'subagent',
          createdAt: meta.createdAt,
          title: meta.title,
        })
        continue
      }

      const prescreen = emptySessionPrescreen({ live, header, summary })
      if (prescreen !== null) {
        skipped.push({ sessionId: sid, scope: 'root', reason: prescreen })
        continue
      }
      try {
        if (liveSession !== undefined && typeof sessions?.flush === 'function') {
          await sessions.flush(liveSession)
        }
        const stored = await readSessionEvents(persistence, sid)
        if (stored.inheritedEventCount > 0) {
          skipped.push({ sessionId: sid, scope: 'root', reason: 'lineage' })
          continue
        }
        if (!hasOnlyInitializationEvents(stored.events)) {
          skipped.push({ sessionId: sid, scope: 'root', reason: 'content' })
          continue
        }
        rootItems.push({
          sessionId: sid,
          archived: false,
          kind: 'empty',
          scope: 'root',
          createdAt: meta.createdAt,
          title: meta.title,
        })
      } catch {
        skipped.push({ sessionId: sid, scope: 'root', reason: 'read-failed' })
      }
    }

    return buildSplitPreview({
      source: 'standalone',
      scannedAt,
      rootTotal,
      subagentTotal,
      rootItems,
      subagentItems,
      skipped,
    })
  }

  async function preview(options = {}) {
    const force = options && options.force === true
    if (!force && cached !== null && Date.now() - cached.scannedAt < cacheTtlMs) {
      return cached
    }
    if (inflight !== null) return inflight
    inflight = scanFresh().then((result) => {
      cached = result
      return result
    }).finally(() => {
      inflight = null
    })
    return inflight
  }

  async function deleteStandaloneSession(sessionId) {
    const sessions = service(ctx, 'sessions')
    const live = sessions?.get?.(sessionId)
    if (live !== undefined) {
      if (typeof sessions.flush === 'function') await sessions.flush(live)
      if (typeof sessions.liveEntryFor === 'function' && typeof sessions.detachEntered === 'function') {
        const entry = sessions.liveEntryFor(live)
        if (entry) sessions.detachEntered(entry)
      }
    }
    const persistence = service(ctx, 'sessionPersistence')
    if (persistence && typeof persistence.delete === 'function') {
      await persistence.delete(sessionId)
    } else if (persistence && typeof persistence.remove === 'function') {
      await persistence.remove(sessionId)
    } else {
      throw new Error('sessionPersistence delete API unavailable')
    }
    try {
      ctx?.emit?.('api-session/removed', sessionId)
    } catch { /* non-fatal */ }
  }

  async function remove(options = {}) {
    const job = deleteQueue.then(async () => {
      const input = options !== null && typeof options === 'object' ? options : {}
      const scope = input.scope === 'root' || input.scope === 'subagent' ? input.scope : 'all'
      const current = await preview({ force: true })

      const rootIds = new Set(current.root.items.map((x) => x.sessionId))
      const subagentIds = new Set(current.subagent.items.map((x) => x.sessionId))

      let targetIds
      if (Array.isArray(input.sessionIds) && input.sessionIds.length > 0) {
        targetIds = [...new Set(input.sessionIds.filter((id) => typeof id === 'string' && id.length > 0))]
      } else if (scope === 'root') {
        targetIds = [...rootIds]
      } else if (scope === 'subagent') {
        targetIds = [...subagentIds]
      } else {
        targetIds = [...rootIds, ...subagentIds]
      }

      const eligible = new Set([...rootIds, ...subagentIds])
      const filteredTargets = targetIds.filter((id) => eligible.has(id))
      const preSkipped = targetIds.filter((id) => !eligible.has(id))

      let deletedSessionIds = []
      let skippedSessionIds = [...preSkipped]
      let failures = []

      if (filteredTargets.length > 0) {
        const registry = service(ctx, 'workspaceRegistry')
        if (registry && typeof registry.deleteEmptySessions === 'function') {
          const res = await registry.deleteEmptySessions({ sessionIds: filteredTargets })
          deletedSessionIds = Array.isArray(res?.deletedSessionIds) ? res.deletedSessionIds : []
          skippedSessionIds = skippedSessionIds.concat(Array.isArray(res?.skippedSessionIds) ? res.skippedSessionIds : [])
          failures = Array.isArray(res?.failures) ? res.failures : []
        } else {
          for (const sid of filteredTargets) {
            try {
              await deleteStandaloneSession(sid)
              deletedSessionIds.push(sid)
            } catch (error) {
              failures.push({ sessionId: sid, message: error instanceof Error ? error.message : String(error) })
            }
          }
        }
      }

      let deletedRootCount = 0
      let deletedSubagentCount = 0
      for (const sid of deletedSessionIds) {
        if (subagentIds.has(sid)) deletedSubagentCount += 1
        else deletedRootCount += 1
      }

      cached = null
      const refreshed = await preview({ force: true })
      return {
        scope,
        requestedSessionIds: targetIds,
        deletedSessionIds,
        deletedRootCount,
        deletedSubagentCount,
        skippedSessionIds,
        failures,
        preview: refreshed,
      }
    })
    deleteQueue = job.then(() => undefined, () => undefined)
    return job
  }

  function dispose() {
    cached = null
    inflight = null
  }

  return { preview, remove, dispose }
}
