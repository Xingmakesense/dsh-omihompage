/**
 * Auto-continue host + card + unrestricted homepage height regression tests.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  AUTO_CONTINUE_DEFAULTS,
  classifyContinueFailure,
  createAutoContinue,
  maxTotalAttemptsOf,
  normalizeAutoContinueConfig,
  resolveRetryPolicy,
} from '../lib/host/auto-continue.js'

const dir = await mkdtemp(join(tmpdir(), 'omihompage-ac-'))
try {
  // 1. Normalization & formula
  assert.equal(maxTotalAttemptsOf(AUTO_CONTINUE_DEFAULTS), 28)
  assert.equal(maxTotalAttemptsOf({ providerRetryMaxRetries: 2, maxAttempts: 4 }), 15)
  const clamped = normalizeAutoContinueConfig({ providerRetryMaxRetries: 99, maxAttempts: 0, delayMs: -5 })
  assert.equal(clamped.providerRetryMaxRetries, 10)
  assert.equal(clamped.maxAttempts, 1)
  assert.equal(clamped.delayMs, 0)

  // 2. Failure classification
  assert.equal(classifyContinueFailure({ code: 'ECONNRESET', message: 'reset' }).code, 'TRANSPORT')
  assert.equal(classifyContinueFailure({ code: 429, message: 'slow down' }).code, 'RATE_LIMIT')
  assert.equal(classifyContinueFailure({ code: 'SERVER', message: '您的账户余额不足，请充值' }).code, 'QUOTA')
  assert.equal(classifyContinueFailure({ code: 401, message: 'unauthorized' }).code, 'AUTH')

  // 3. Policy builder excludes blocked codes & shifts jitter per extra round
  const p0 = resolveRetryPolicy(normalizeAutoContinueConfig({}), { maxDelayMs: 5000, jitterRatio: 0.1 }, 0)
  const p1 = resolveRetryPolicy(normalizeAutoContinueConfig({}), { maxDelayMs: 5000, jitterRatio: 0.1 }, 1)
  assert.equal(p0.maxRetries, 3)
  assert.ok(!p0.retryableCodes.includes('AUTH'))
  assert.ok(!p0.retryableCodes.includes('QUOTA'))
  assert.notEqual(p0.jitterRatio, p1.jitterRatio)

  // 4. Live engine: hook override, extra rounds, halt, blocked codes, atomic persistence, dispose
  const listeners = new Map()
  const effects = []
  const ctx = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {
        const list = listeners.get(event) || []
        const i = list.indexOf(fn)
        if (i >= 0) list.splice(i, 1)
      }
    },
    effect(fn) {
      effects.push(fn())
    },
  }

  const engine = createAutoContinue({ ctx, storageRoot: () => dir })
  await engine.save({ enabled: true, providerRetryMaxRetries: 2, maxAttempts: 2, delayMs: 0, emitProminentError: true })

  const recover = listeners.get('agent/request-error')[0]
  assert.equal(typeof recover, 'function')

  // Retryable failure: official budget spent -> extra rounds 1 and 2 retry, 3rd halts
  const agent = { session: { id: 'sess-1' } }
  const r1 = await recover({ agent, turn: 1, failure: { code: 'TIMEOUT', message: 'timed out' }, retryPolicy: {} }, async () => ({ kind: 'abort' }))
  assert.deepEqual(r1, { kind: 'retry' })
  const r2 = await recover({ agent, turn: 1, failure: { code: 'TIMEOUT', message: 'timed out' }, retryPolicy: {} }, async () => ({ kind: 'abort' }))
  assert.deepEqual(r2, { kind: 'retry' })
  const r3 = await recover({ agent, turn: 1, failure: { code: 'TIMEOUT', message: 'timed out' }, retryPolicy: {} }, async () => ({ kind: 'abort' }))
  assert.deepEqual(r3, { kind: 'abort' })

  // Non-retryable AUTH failure must never extra-continue
  const rAuth = await recover({ agent, turn: 2, failure: { code: 'AUTH', message: 'bad key' }, retryPolicy: {} }, async () => ({ kind: 'abort' }))
  assert.deepEqual(rAuth, { kind: 'abort' })

  const snap = await engine.state()
  assert.equal(snap.maxTotalAttempts, 9)
  assert.equal(snap.stats.extraContinuations, 2)
  assert.equal(snap.stats.halted, 1)
  assert.ok(snap.activeNotices.length >= 1)
  assert.ok(snap.recentEvents.length >= 3)

  // Dismiss notices
  const afterClear = await engine.dismiss({ clearAll: true })
  assert.equal(afterClear.activeNotices.length, 0)

  // Persistence survives fresh engine instance
  const engine2 = createAutoContinue({ ctx: null, storageRoot: () => dir })
  const loaded = await engine2.state()
  assert.equal(loaded.config.providerRetryMaxRetries, 2)
  assert.equal(loaded.config.maxAttempts, 2)
  assert.equal(loaded.config.delayMs, 0)

  // Reset restores defaults
  const reset = await engine2.save({ reset: true })
  assert.equal(reset.config.providerRetryMaxRetries, 3)
  assert.equal(reset.config.maxAttempts, 6)
  assert.equal(reset.maxTotalAttempts, 28)

  // Dispose removes all listeners
  engine.dispose()
  assert.equal((listeners.get('agent/request-error') || []).length, 0)
  assert.equal((listeners.get('session/event') || []).length, 0)
  assert.equal((listeners.get('agent/disposed') || []).length, 0)

  // 5. Verify unrestricted homepage height in built client styles
  const { readFileSync } = await import('node:fs')
  const framework = readFileSync(new URL('../lib/framework.part.js', import.meta.url), 'utf8')
  assert.ok(framework.includes("'.ph-panel{position:relative;display:flex;flex-direction:column;gap:12px;padding:16px;min-height:100%;height:100%;overflow-y:auto;overflow-x:hidden;"),
    '.ph-panel must scroll vertically without overflow:hidden clipping')
  assert.ok(framework.includes("'.ph-stage{position:relative;flex:1 0 auto;min-height:0;display:flex;flex-direction:column}'"),
    '.ph-stage must grow freely vertically')
  assert.ok(!framework.includes('max-height:70%') && !framework.includes('max-height:75%'),
    '.ph-studio must not cap vertical height at 70%/75%')
  assert.ok(framework.includes("'--ph-row-span': String(span.h)"),
    '.ph-cell must expose --ph-row-span so multi-row cards on the last row expand downward')
  assert.ok(framework.includes('min-height:calc(var(--ph-row,128px) * var(--ph-row-span,1) + var(--ph-gap,14px) * (var(--ph-row-span,1) - 1))'),
    '.ph-shell min-height must scale with --ph-row-span')

  // 6. Verify autoContinueSave / autoContinueDismiss always wrap payload in { options: ... } for typert gateway
  const acCard = readFileSync(new URL('../lib/cards/auto-continue.js', import.meta.url), 'utf8')
  assert.ok(acCard.includes("remoteCall('homepage/autoContinueSave', { options: payload })"),
    'autoContinueSave must pass { options: payload } to match typert descriptor')
  assert.ok(acCard.includes("remoteCall('homepage/autoContinueDismiss', { options: { clearAll: true } })"),
    'autoContinueDismiss clearAll must pass { options: ... }')
  assert.ok(acCard.includes("remoteCall('homepage/autoContinueDismiss', { options: { id: n.id } })"),
    'autoContinueDismiss id must pass { options: ... }')

  console.log('auto-continue: host recovery, persistence, disposal, typert options envelope and unrestricted multi-row height checks passed')
} finally {
  await rm(dir, { recursive: true, force: true })
}
