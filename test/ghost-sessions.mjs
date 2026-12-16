/**
 * Ghost & empty session cleaner tests:
 * Verifies separate root vs subagent statistics, conservative protection rules,
 * scoped deletion (`root` / `subagent` / `all`), workspaceRegistry delegation,
 * and typert `{ options }` envelope calls in `lib/cards/ghost-sessions.js`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createGhostSessions, hasOnlyInitializationEvents } from '../lib/host/ghost-sessions.js'

// 1. Initialization event filter
assert.equal(hasOnlyInitializationEvents([]), true)
assert.equal(hasOnlyInitializationEvents([{ type: 'model/selection' }, { type: 'permission/preset' }]), true)
assert.equal(hasOnlyInitializationEvents([{ type: 'model/selection' }, { type: 'user/message' }]), false)

// 2. Standalone mode: separate root vs subagent split statistics + scoped deletion
{
  const headers = [
    { id: 'root-empty-1', origin: 'user' },
    { id: 'root-content-1', origin: 'user' },
    { id: 'root-running-1', origin: 'user' },
    { id: 'root-fork-1', origin: 'user', isSeeded: true },
    { id: 'sub-ghost-1', origin: 'subagent' },
    { id: 'sub-ghost-2', origin: 'subagent' },
    { id: 'sub-referenced-1', origin: 'subagent' },
    { id: 'sub-live-1', origin: 'subagent' },
  ]
  const eventsById = {
    'root-empty-1': [{ type: 'model/selection' }],
    'root-content-1': [
      { type: 'user/message' },
      { type: 'subagent/catalog', data: { childId: 'sub-referenced-1' } },
      { type: 'subagent/catalog', data: { childId: 'sub-ghost-2', removed: true } },
    ],
    'root-running-1': [],
    'root-fork-1': [],
    'sub-ghost-1': [{ type: 'user/message' }],
    'sub-ghost-2': [],
    'sub-referenced-1': [],
    'sub-live-1': [],
  }
  const deleted = []
  const removedEvents = []
  const ctx = {
    get(key) {
      if (key === 'sessionPersistence') {
        return {
          async list() { return headers.filter((h) => !deleted.includes(h.id)) },
          async readFrom(id) { return { events: eventsById[id] || [], inheritedEventCount: 0 } },
          async delete(id) { deleted.push(id) },
        }
      }
      if (key === 'sessions') {
        return { get(id) { return id === 'sub-live-1' ? { id } : undefined } }
      }
      if (key === 'sessionController') {
        return {
          async list() {
            return { items: [{ sessionId: 'root-running-1', running: true }] }
          },
        }
      }
      return undefined
    },
    emit(ev, id) {
      if (ev === 'api-session/removed') removedEvents.push(id)
    },
  }

  const cleaner = createGhostSessions({ ctx, cacheTtlMs: 0 })
  const preview = await cleaner.preview()
  assert.equal(preview.source, 'standalone')

  // Root split stats: 4 total (1 empty candidate, 3 protected: content, running, lineage)
  assert.equal(preview.root.total, 4)
  assert.equal(preview.root.candidates, 1)
  assert.equal(preview.root.protected, 3)
  assert.deepEqual(preview.root.items.map((x) => x.sessionId), ['root-empty-1'])

  // Subagent split stats: 4 total (2 ghost candidates, 2 protected: referenced, live)
  assert.equal(preview.subagent.total, 4)
  assert.equal(preview.subagent.candidates, 2)
  assert.equal(preview.subagent.protected, 2)
  assert.deepEqual(preview.subagent.items.map((x) => x.sessionId).sort(), ['sub-ghost-1', 'sub-ghost-2'])

  // Totals
  assert.equal(preview.totals.total, 8)
  assert.equal(preview.totals.candidates, 3)
  assert.equal(preview.totals.protected, 5)

  // Delete ONLY subagent ghosts first
  const delSub = await cleaner.remove({ scope: 'subagent' })
  assert.equal(delSub.deletedRootCount, 0)
  assert.equal(delSub.deletedSubagentCount, 2)
  assert.deepEqual(delSub.deletedSessionIds.sort(), ['sub-ghost-1', 'sub-ghost-2'])
  assert.equal(delSub.preview.root.candidates, 1, 'root empty session must remain untouched when scope=subagent')
  assert.equal(delSub.preview.subagent.candidates, 0)

  // Delete ONLY root empty sessions next
  const delRoot = await cleaner.remove({ scope: 'root' })
  assert.equal(delRoot.deletedRootCount, 1)
  assert.equal(delRoot.deletedSubagentCount, 0)
  assert.deepEqual(delRoot.deletedSessionIds, ['root-empty-1'])
  assert.equal(delRoot.preview.totals.candidates, 0)
  assert.equal(removedEvents.length, 3)
}

// 3. Unreadable parent log aborts subagent ghost sweep safely
{
  const ctx = {
    get(key) {
      if (key === 'sessionPersistence') {
        return {
          async list() { return [{ id: 'parent-broken', origin: 'user' }, { id: 'sub-1', origin: 'subagent' }] },
          async readFrom(id) {
            if (id === 'parent-broken') throw new Error('corrupt')
            return { events: [], inheritedEventCount: 0 }
          },
        }
      }
      return undefined
    },
  }
  const cleaner = createGhostSessions({ ctx, cacheTtlMs: 0 })
  const preview = await cleaner.preview()
  assert.equal(preview.subagent.candidates, 0, 'unreadable parent log must prevent deleting any subagent')
  assert.equal(preview.skipped.find((s) => s.sessionId === 'sub-1')?.reason, 'reference-unreadable')
}

// 4. Delegated workspaceRegistry mode preserves root/subagent split counts
{
  const delegatedDeletes = []
  const ctx = {
    get(key) {
      if (key === 'workspaceRegistry') {
        return {
          async previewEmptySessions() {
            return {
              items: [
                { sessionId: 'r-1', archived: false, kind: 'empty' },
                { sessionId: 'g-1', archived: false, kind: 'ghost' },
              ],
              skipped: [
                { sessionId: 'r-2', reason: 'content' },
                { sessionId: 'g-2', reason: 'referenced' },
              ],
            }
          },
          async deleteEmptySessions({ sessionIds }) {
            delegatedDeletes.push(...sessionIds)
            return { deletedSessionIds: sessionIds, skippedSessionIds: [], failures: [] }
          },
        }
      }
      return undefined
    },
  }
  const cleaner = createGhostSessions({ ctx, cacheTtlMs: 0 })
  const p = await cleaner.preview()
  assert.equal(p.source, 'workspaceRegistry')
  assert.equal(p.root.total, 2)
  assert.equal(p.root.candidates, 1)
  assert.equal(p.subagent.total, 2)
  assert.equal(p.subagent.candidates, 1)

  const res = await cleaner.remove({ scope: 'all' })
  assert.equal(res.deletedRootCount, 1)
  assert.equal(res.deletedSubagentCount, 1)
  assert.deepEqual(delegatedDeletes.sort(), ['g-1', 'r-1'])
}

// 5. Client card uses typert { options: ... } envelopes
{
  const src = readFileSync(new URL('../lib/cards/ghost-sessions.js', import.meta.url), 'utf8')
  assert.ok(src.includes("remoteCall('homepage/ghostSessionsPreview', { options: { force: true } })"))
  assert.ok(src.includes("remoteCall('homepage/ghostSessionsDelete', { options: { scope: scope } })"))
}

console.log('ghost-sessions: split root/subagent stats, safety rules, scoped cleanup and typert envelopes passed')
