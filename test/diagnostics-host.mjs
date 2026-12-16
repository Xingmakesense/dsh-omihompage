/**
 * diagnostics-host: unit & integration tests for the migrated diagnostics
 * projection engine, lazy host registration, model failure observation,
 * error classification, session diagnosis, atomic repair, and session details.
 *
 * Run: node test/diagnostics-host.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PROJECTION_KEY, STATE_VERSION,
  buildDiagnosticsSummary, initialState, reduceEvent, viewOf,
} from '../lib/host/diagnostics-engine.js'
import {
  classifySessionError, countConversationTurns, decodeRepairLog,
  jsonlSessionDirectory, normalizeAutomationSources,
} from '../lib/host/diagnostics-repair.js'
import { createDiagnostics } from '../lib/host/diagnostics.js'

let checks = 0
const ok = (v, m) => { checks += 1; assert.ok(v, m) }
const is = (a, b, m) => { checks += 1; assert.equal(a, b, m) }

// ------------------------------------------------ 1. Engine fold & findings

{
  let state = initialState({ id: 'sess-fold', cwd: '/workspace/app' }, 0)
  const t0 = Date.now() - 10_000
  const events = [
    { seq: 1, time: t0, type: 'request/header', data: { header: { config: { provider: 'deepseek', model: 'deepseek-chat' } } } },
    { seq: 2, time: t0 + 10, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'fix it' }] } },
    { seq: 3, time: t0 + 20, type: 'turn/start', data: { turn: 1 } },
    { seq: 4, time: t0 + 30, type: 'step/start', data: { turn: 1, step: 1 } },
    { seq: 5, time: t0 + 40, type: 'llm/retry', data: { turn: 1, step: 1, failure: { code: 'RATE_LIMIT', message: '429' } } },
    { seq: 6, time: t0 + 50, type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 50 } } },
  ]
  // 4 identical failing tool calls in turn 1 -> triggers 1 repeated-failure finding with count=4
  for (let i = 0; i < 4; i += 1) {
    const baseSeq = 10 + i * 2
    const callId = 'c-' + i
    events.push({ seq: baseSeq, time: t0 + 100 + i * 20, type: 'tool/call', data: { turn: 1, step: 1, callId, name: 'bash', arguments: '{"cmd":"npm test"}' } })
    events.push({
      seq: baseSeq + 1, time: t0 + 110 + i * 20, type: 'tool/result',
      data: { turn: 1, step: 1, message: { content: [{ type: 'tool-result', toolCallId: callId, isError: true, content: [{ type: 'text', text: 'exit 1' }] }] } },
    })
  }
  events.push({ seq: 30, time: t0 + 500, type: 'step/end', data: { turn: 1, step: 1 } })
  events.push({ seq: 31, time: t0 + 510, type: 'turn/end', data: { turn: 1 } })

  for (const event of events) state = reduceEvent(state, event)
  const view = viewOf(state)
  is(view.version, STATE_VERSION, 'view carries version 5')
  is(view.totals.retries, 1, 'fold counts llm/retry')
  is(view.totals.toolErrors, 4, 'fold counts tool errors')
  is(view.toolStats.length, 1, 'toolStats tracks bash')
  is(view.toolStats[0].errors, 4, 'bash error count')
  is(view.findings.length, 1, 'repeated failure chain deduplicates into one finding')
  is(view.findings[0].kind, 'repeated-failure', 'finding kind')
  is(view.findings[0].count, 4, 'finding tracks updated chain length')

  const summary = buildDiagnosticsSummary([{ sessionId: 'sess-fold', value: view, updatedAt: t0 + 510, cwd: '/workspace/app' }], { range: '30', total: 1 })
  is(summary.totals.errorSessions, 1, 'summary counts error session')
  is(summary.totals.toolErrors, 4, 'summary totals tool errors')
  is(summary.totals.retries, 1, 'summary totals retries')
  is(summary.totals.findings, 1, 'summary totals findings')
  is(summary.toolErrors[0].name, 'bash', 'toolErrors aggregates bash')
  is(summary.findings[0].sessionId, 'sess-fold', 'finding retains sessionId')
}

// ------------------------------------------------ 2. Lazy projection & model failures

{
  let registerCalls = 0
  let snapshotCalls = 0
  const listeners = new Map()
  const now = Date.now()
  let folded = initialState({ id: 'live-1' }, 0)
  folded = reduceEvent(folded, { seq: 1, time: now - 1000, type: 'turn/start', data: { turn: 1 } })
  folded = reduceEvent(folded, { seq: 2, time: now - 900, type: 'step/start', data: { turn: 1, step: 1 } })
  folded = reduceEvent(folded, { seq: 3, time: now - 800, type: 'tool/call', data: { turn: 1, step: 1, callId: 'tc1', name: 'read_file', arguments: '{}' } })
  folded = reduceEvent(folded, { seq: 4, time: now - 700, type: 'tool/result', data: { turn: 1, step: 1, message: { content: [{ type: 'tool-result', toolCallId: 'tc1', isError: true, content: [{ type: 'text', text: 'ENOENT' }] }] } } })
  const view = viewOf(folded)

  const liveSession = { id: 'live-1', seq: 4, header: { id: 'live-1', createdAt: now - 2000 } }
  const sessionProjections = {
    async register(def) {
      registerCalls += 1
      is(def.key, PROJECTION_KEY, 'projection registers under dsh-omihompage namespace')
      is(def.stateVersion, STATE_VERSION, 'projection registers stateVersion 5')
    },
    getProjections(session, keys) {
      snapshotCalls += 1
      is(keys[0], PROJECTION_KEY, 'snapshots own projection key')
      return { values: { [PROJECTION_KEY]: view } }
    },
  }
  const sessions = { list: () => [liveSession], get: (id) => (id === 'live-1' ? liveSession : undefined) }
  const ctx = {
    get: (k) => (k === 'sessionProjections' ? sessionProjections : k === 'sessions' ? sessions : undefined),
    on(event, fn) {
      listeners.set(event, fn)
      return () => { listeners.delete(event) }
    },
    inject(deps, cb) {
      cb({ sessionProjections, sessions })
      return () => {}
    },
  }

  const diag = createDiagnostics(ctx)
  is(registerCalls, 0, 'zero startup cost: projection is NOT registered until overview() is called')

  // Simulate model failure observation
  const emit = listeners.get('session/event')
  ok(typeof emit === 'function', 'session/event observer attached')
  emit({ id: 'live-1' }, { type: 'llm/retry', time: now - 500, data: { failure: { code: 'RATE_LIMIT', message: '429 too many requests' } } })
  emit({ id: 'live-2' }, { type: 'turn/end', time: now - 100, data: { reason: { kind: 'error', error: { code: 'QUOTA', message: 'insufficient balance' } } } })

  const first = await diag.overview({ range: '30' })
  is(registerCalls, 1, 'projection registered lazily on first overview()')
  is(snapshotCalls, 1, 'live session snapshotted once')
  is(first.projectionAvailable, true, 'projection marked available')
  is(first.errorSessions.length, 1, 'error session reported')
  is(first.toolErrors[0].name, 'read_file', 'tool error reported')
  is(first.failures.length, 2, 'both model failures observed')
  is(first.failures[0].code, 'QUOTA', 'newest failure sorted first')
  is(first.failures[0].kind, 'halt', 'turn/end error marked halt')
  is(first.failures[1].kind, 'retry', 'llm/retry marked retry')

  // Second call with unchanged session.seq reuses snapshot cache!
  await diag.overview({ range: '30' })
  is(registerCalls, 1, 'projection registered only once')
  is(snapshotCalls, 1, 'unchanged seq served from snapshot cache without re-snapshotting')

  diag.dispose()
  is(listeners.size, 0, 'dispose removes session/event listener')
}

// ------------------------------------------------ 3. Graceful fallback without projection

{
  const diag = createDiagnostics({ get: () => undefined })
  const res = await diag.overview({ range: '7' })
  is(res.projectionAvailable, false, 'reports projectionAvailable=false when host lacks sessionProjections')
  is(res.errorSessions.length, 0, 'empty error sessions without projection')
  diag.dispose()
}

// ------------------------------------------------ 4. Error classification & turn count

{
  is(classifySessionError(new Error('first frame is not exactly one header line')).code, 'repair-frame', 'classifies repair-frame')
  is(classifySessionError(new Error('unclassified message source')).code, 'legacy-source', 'classifies legacy-source')
  is(classifySessionError(Object.assign(new Error('missing'), { code: 'ENOENT' })).code, 'missing', 'classifies ENOENT')
  is(classifySessionError(Object.assign(new Error('denied'), { code: 'EACCES' })).code, 'permission', 'classifies EACCES')
  is(classifySessionError(new Error('Unexpected token in JSON')).code, 'corrupt', 'classifies corrupt JSON')

  const turns = countConversationTurns([
    { type: 'user/message', data: { source: { kind: 'user' } } },
    { type: 'user/message', data: { source: { kind: 'automation' } } },
    { type: 'assistant/message', data: {} },
    { type: 'user/message', data: { message: { source: { kind: 'user' } } } },
  ])
  is(turns, 2, 'counts only user-authored turns')
}

// ------------------------------------------------ 5. End-to-end diagnose, repair & sessionDetails

{
  const root = await mkdtemp(join(tmpdir(), 'dsh-omihompage-diag-'))
  try {
    const sessionId = 'legacy-sess-1'
    const header = { id: sessionId, createdAt: 1700000000000 }
    const sessionDir = join(root, '_no-cwd', sessionId)
    await mkdir(sessionDir, { recursive: true })
    const oldLog = join(sessionDir, 'session.jsonl')
    const newLog = join(sessionDir, 'session.v3.jsonl')

    const v0Lines = [
      { type: 'session', version: 0, id: sessionId, createdAt: header.createdAt },
      {
        seq: 0, time: 1700000001000, type: 'user/message',
        data: { source: { kind: 'automation', automationId: 'auto-1', runId: 'run-1', scheduledFor: '2026-01-01T00:00:00Z' }, content: [{ type: 'text', text: 'hello' }] },
      },
      {
        seq: 1, time: 1700000002000, type: 'user/message',
        data: { source: { kind: 'instruction-hint', form: 'hint' }, content: [{ type: 'text', text: 'hint' }] },
      },
      {
        seq: 2, time: 1700000003000, type: 'user/message',
        data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'user prompt' }] },
      },
    ]
    await writeFile(oldLog, v0Lines.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8')

    // Verify helper exports
    const decoded = decodeRepairLog(await readFile(oldLog), false)
    is(decoded.length, 4, 'decodeRepairLog parses plain JSONL')
    const norm = normalizeAutomationSources(decoded)
    is(norm.count, 2, 'normalizeAutomationSources rewrites automation + instruction-hint')
    is(norm.rows[1].data.source.kind, 'plugin', 'automation rewritten to plugin source')
    is(norm.rows[2].data.source.plugin, 'agent-instructions', 'instruction-hint rewritten to agent-instructions')

    let leased = false
    let released = false
    let repairedOnDisk = false
    const persistence = {
      name: 'session-persistence-jsonl',
      root,
      generationFormat: {
        currentVersion: 3,
        createRestore(h) {
          const events = []
          return {
            decodeRow(row) { events.push(row) },
            finish() { return { header: { id: h.id, createdAt: h.createdAt }, events, inheritedEventCount: 0 } },
          }
        },
        encodeHeader(h) { return { type: 'session', version: 3, id: h.id, createdAt: h.createdAt } },
        encodeEvent(e) { return e },
      },
      async list() { return [{ header }] },
      locate(h) { return { kind: 'jsonl', path: join(root, '_no-cwd', h.id, 'session.v3.jsonl') } },
      async acquireLease() {
        leased = true
        return { async release() { released = true } }
      },
      async readFrom(id) {
        if (id !== sessionId) throw new Error('ENOENT')
        try {
          const text = await readFile(newLog, 'utf8')
          repairedOnDisk = true
          return text.trimEnd().split('\n').slice(1).map((line) => JSON.parse(line))
        } catch {
          throw new Error('unclassified message source')
        }
      },
    }
    is(jsonlSessionDirectory(persistence, header, persistence.locate(header)), sessionDir, 'verifies JSONL session directory ownership')

    const ctx = {
      get: (k) => (k === 'sessionPersistence' ? persistence : k === 'sessions' ? { list: () => [], get: () => undefined } : undefined),
    }
    const diag = createDiagnostics(ctx)

    // Diagnose finds 2 convertible legacy sources and returns a 64-hex token
    const d = await diag.diagnose({ sessionId })
    is(d.code, 'ready', 'diagnose reports ready for legacy-source log')
    is(d.repairable, true, 'diagnose marks repairable=true')
    is(d.count, 2, 'diagnose counts 2 convertible sources')
    ok(/^[a-f0-9]{64}$/.test(d.token), 'diagnose issues SHA-256 repair token')

    // Tampered token is rejected
    await assert.rejects(diag.repair({ sessionId, token: '0'.repeat(64) }), /日志已变化/)

    // Valid token repairs atomically under lease and preserves original log
    const r = await diag.repair({ sessionId, token: d.token })
    is(r.repaired, true, 'repair succeeds')
    is(r.code, 'repaired', 'repair returns repaired code')
    is(leased, true, 'repair acquired write lease')
    is(released, true, 'repair released write lease')
    is(repairedOnDisk, true, 'post-repair verification read v3 log')
    ok((await readFile(oldLog, 'utf8')).includes('"automation"'), 'original v0 log is preserved untouched')

    // Re-diagnosing now returns healthy
    const after = await diag.diagnose({ sessionId })
    is(after.code, 'healthy', 're-diagnose reports healthy after repair')
    is(after.repairable, false, 'healthy session needs no repair')

    // Session details exposes turnCount and ONLY basename (never host directory)
    const det = await diag.details({ sessionIds: [sessionId] })
    is(det.items.length, 1, 'details returns 1 item')
    is(det.items[0].turnCount, 1, 'details counts 1 user turn')
    is(det.items[0].path, sessionId, 'details returns basename only')
    ok(!det.items[0].path.includes(root), 'details never leaks host filesystem path')

    diag.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

console.log('diagnostics-host: ' + checks + ' checks passed')
