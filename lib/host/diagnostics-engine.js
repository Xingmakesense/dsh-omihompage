/**
 * Replayable diagnostics projection engine and summary builder for dsh-omihompage.
 *
 * Pure fold over committed DSH session events — zero external dependencies,
 * no prompt/reasoning/tool-body retention, no writes.
 *
 * @module dsh-omihompage/host/diagnostics-engine
 */
import { createHash } from 'node:crypto'

export const PROJECTION_KEY = 'omihompageDiagnostics'
export const STATE_VERSION = 5
export const SLOT_MS = 15 * 60 * 1000
export const SLOT_CAP = 8640
export const TURN_LOG_CAP = 500
export const RANGES = ['1', '7', '30', '180', 'all']

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isCount = (v) => Number.isSafeInteger(v) && v >= 0
const elapsed = (start, end) => (start === null ? 0 : Math.max(0, end - start))
const zero = (n) => (Number.isFinite(n) ? n : 0)

export function emptyStats() {
  return {
    calls: 0, reported: 0, exactTotals: 0, tokens: 0, input: 0, output: 0,
    cacheRead: 0, cacheWrite: 0, cacheReports: 0, reasoning: 0, reasoningReports: 0,
    modelMs: 0, timedCalls: 0, firstMs: 0, firstSamples: 0, reasoningMs: 0,
    tools: 0, toolErrors: 0, toolMs: 0, bashMs: 0, retries: 0,
  }
}

export function emptySurface() {
  return { system: 0, tools: 0, memory: 0, files: 0, results: 0, conversation: 0 }
}

export function emptyToolStat(name) {
  return { name, calls: 0, errors: 0, toolMs: 0, stepTokens: 0, resultChars: 0 }
}

export function initialState(header = {}, inherited = 0) {
  return {
    version: STATE_VERSION,
    sessionId: String(header && header.id !== undefined ? header.id : ''),
    skip: inherited,
    seq: -1,
    updatedAt: 0,
    route: { provider: 'unknown', model: 'unknown' },
    totals: emptyStats(),
    models: [],
    days: [],
    turn: null,
    open: null,
    tools: [],
    previousFailure: null,
    findings: [],
    findingCount: 0,
    contextWindow: null,
    surfaceNodes: [],
    surface: emptySurface(),
    surfacePartial: false,
    lastSurface: null,
    requests: [],
    cwd: typeof header?.cwd === 'string' && header.cwd ? header.cwd : null,
    preset: typeof header?.agentPreset === 'string' && header.agentPreset ? header.agentPreset : null,
    prompts: 0,
    stepTokens: null,
    stepCalls: [],
    toolStats: [],
    skillStats: [],
    turns: [],
  }
}

function normalizeUsage(value) {
  if (!isRecord(value) || !isCount(value.inputTokens) || !isCount(value.outputTokens)) return null
  const optional = ['cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens']
  if (optional.some((k) => value[k] !== undefined && !isCount(value[k]))) return null
  const minimum = value.inputTokens + value.outputTokens + (value.cacheReadTokens ?? 0) + (value.cacheWriteTokens ?? 0)
  if (!Number.isSafeInteger(minimum) || (value.totalTokens !== undefined && value.totalTokens < minimum)) return null
  return {
    input: value.inputTokens,
    output: value.outputTokens,
    cacheRead: value.cacheReadTokens ?? 0,
    cacheWrite: value.cacheWriteTokens ?? 0,
    reasoning: value.reasoningTokens ?? null,
    cacheReported: value.cacheReadTokens !== undefined || value.cacheWriteTokens !== undefined,
    tokens: value.totalTokens ?? minimum,
    exact: value.totalTokens !== undefined,
  }
}

function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical)
  if (isRecord(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]))
  return v
}

function fingerprint(v) {
  try {
    let text = typeof v === 'string' ? v : JSON.stringify(v)
    if (!text || text.length > 65536) return null
    try { text = JSON.stringify(canonical(JSON.parse(text))) } catch { /* raw string */ }
    return createHash('sha256').update(text).digest('hex')
  } catch {
    return null
  }
}

function signatureOf(name, args) {
  const hash = fingerprint(args)
  return hash === null ? null : fingerprint([name, hash])
}

function textLengthOf(content) {
  if (!Array.isArray(content)) return 0
  let total = 0
  for (const block of content) {
    if (isRecord(block) && typeof block.text === 'string') total += block.text.length
  }
  return total
}

function toolStatRow(s, name) {
  let row = s.toolStats.find((t) => t.name === name)
  if (!row) {
    row = emptyToolStat(name)
    s.toolStats.push(row)
  }
  return row
}

function flushStepCalls(s, turn, step) {
  const st = s.stepTokens
  const calls = s.stepCalls
  s.stepCalls = []
  if (!st || st.turn !== turn || st.step !== step || !calls.length) return
  for (const c of calls) toolStatRow(s, c.name).stepTokens += st.tokens
}

function modelRow(s, route) {
  const effort = typeof route?.effort === 'string' ? route.effort : null
  let row = s.models.find((m) => m.provider === route.provider && m.model === route.model && (m.effort ?? null) === effort)
  if (!row) {
    row = { provider: route.provider, model: route.model, ...(effort ? { effort } : {}), ...emptyStats() }
    s.models.push(row)
  }
  return row
}

const CHARS_PER_TOKEN = 4
const ROLE_OVERHEAD = 4
const SURFACE_NODE_CAP = 3000
const REQUEST_CAP = 60
const SURFACE_TYPES = new Set(['system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result'])
const BUCKETS = ['system', 'tools', 'memory', 'files', 'results', 'conversation']

function priceMessage(message) {
  let text
  try { text = JSON.stringify(message?.content ?? '') } catch { return 0 }
  if (typeof text !== 'string' || text.length === 0 || text === '""' || text === '[]') return 0
  return Math.ceil(text.length / CHARS_PER_TOKEN) + ROLE_OVERHEAD
}

function priceTools(header) {
  if (!isRecord(header) || !Array.isArray(header.tools) || header.tools.length === 0) return 0
  try { return Math.ceil(JSON.stringify(header.tools).length / CHARS_PER_TOKEN) } catch { return 0 }
}

function bucketFor(type, message) {
  if (type === 'system/message') return 'system'
  if (type === 'developer/message') return 'memory'
  if (type === 'tool/result') return 'results'
  if (type === 'assistant/message') return 'conversation'
  if (type === 'user/message') {
    const source = isRecord(message?.source) ? message.source : null
    const kind = typeof source?.kind === 'string' ? source.kind : 'user'
    if (kind !== 'user') return 'memory'
    const blocks = Array.isArray(message?.content) ? message.content : []
    return blocks.some((b) => isRecord(b) && (b.type === 'file' || b.type === 'image')) ? 'files' : 'conversation'
  }
  return 'conversation'
}

function surfaceTotal(buckets) {
  let total = 0
  for (const k of BUCKETS) total += buckets[k]
  return total
}

function surfaceTotals(s) {
  return { ...s.surface, total: surfaceTotal(s.surface) }
}

function surfaceDiff(now, before) {
  const delta = { total: 0 }
  for (const k of BUCKETS) delta[k] = (now[k] ?? 0) - (before?.[k] ?? 0)
  delta.total = (now.total ?? 0) - (before?.total ?? 0)
  return delta
}

function applySurface(s, event) {
  const d = event.data
  const tokens = priceMessage(d.message)
  if (tokens === 0) return
  const bucket = bucketFor(event.type, d.message)
  const op = event.surfaceOp ?? d.surfaceOp
  if (isRecord(op) && op.op === 'replace' && isCount(op.startSeq) && isCount(op.endSeq)) {
    const start = op.startSeq
    const end = op.endSeq
    for (const n of s.surfaceNodes) {
      if (n.seq >= start && n.seq <= end) s.surface[n.bucket] = Math.max(0, s.surface[n.bucket] - n.tokens)
    }
    s.surfaceNodes = s.surfaceNodes.filter((n) => n.seq < start || n.seq > end)
  }
  s.surfaceNodes.push({ seq: event.seq, bucket, tokens })
  if (s.surfaceNodes.length > SURFACE_NODE_CAP) {
    const dropped = s.surfaceNodes.slice(0, s.surfaceNodes.length - SURFACE_NODE_CAP)
    for (const n of dropped) s.surface[n.bucket] = Math.max(0, s.surface[n.bucket] - n.tokens)
    s.surfaceNodes = s.surfaceNodes.slice(-SURFACE_NODE_CAP)
    s.surfacePartial = true
  }
  s.surface[bucket] += tokens
}

function books(s, route = s.route) {
  return [s.totals, modelRow(s, route), ...(s.turn ? [s.turn.stats] : [])]
}

function creditDay(s, time, route, u) {
  const start = Math.floor(time / SLOT_MS) * SLOT_MS
  let day = s.days.find((d) => d.start === start)
  if (!day) {
    day = { start, tokens: 0, models: [] }
    s.days.push(day)
    s.days.sort((a, b) => a.start - b.start)
  }
  day.tokens += u.tokens
  const effort = typeof route?.effort === 'string' ? route.effort : null
  let row = day.models.find((m) => m.provider === route.provider && m.model === route.model && (m.effort ?? null) === effort)
  if (!row) {
    row = { provider: route.provider, model: route.model, ...(effort ? { effort } : {}), tokens: 0 }
    day.models.push(row)
  }
  row.tokens += u.tokens
  if (s.days.length > SLOT_CAP) s.days = s.days.slice(s.days.length - SLOT_CAP)
}

function begin(s, d, time, uncertain = false) {
  s.open = {
    turn: d.turn, step: d.step, start: uncertain ? null : time, first: null,
    reasoningFirst: null, reasoningLast: null, lastContentAt: null, usage: null, route: { ...s.route },
  }
}

function settle(s, time, usage, source, surfaceSnapshot = null) {
  const a = s.open
  if (!a) return
  const route = isRecord(source) && typeof source.provider === 'string' && typeof source.model === 'string'
    ? { provider: source.provider, model: source.model, ...(a.route?.effort ? { effort: a.route.effort } : {}) }
    : a.route
  s.route = route
  const u = usage === undefined || usage === null ? a.usage : normalizeUsage(usage)
  for (const b of books(s, route)) {
    b.calls++
    if (a.start !== null) { b.timedCalls++; b.modelMs += elapsed(a.start, time) }
    if (a.start !== null && a.first !== null) { b.firstSamples++; b.firstMs += elapsed(a.start, a.first) }
    if (a.reasoningFirst !== null && a.reasoningLast !== null) b.reasoningMs += elapsed(a.reasoningFirst, a.reasoningLast)
    if (u) {
      b.reported++
      b.exactTotals += Number(u.exact)
      b.tokens += u.tokens
      for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) b[k] += u[k]
      if (u.cacheReported) b.cacheReports = (b.cacheReports ?? 0) + 1
      if (u.reasoning !== null) { b.reasoningReports++; b.reasoning += u.reasoning }
    }
  }
  if (u) {
    creditDay(s, time, route, u)
    const surface = surfaceSnapshot ?? surfaceTotals(s)
    s.requests.push({
      turn: a.turn, step: a.step, seq: s.seq, endedAt: time, route: { ...route }, usage: u,
      firstMs: a.start === null || a.first === null ? null : elapsed(a.start, a.first),
      modelMs: a.start === null ? null : elapsed(a.start, time),
      reasoningMs: a.reasoningFirst === null || a.reasoningLast === null ? null : elapsed(a.reasoningFirst, a.reasoningLast),
      surface, delta: surfaceDiff(surface, s.lastSurface),
    })
    if (s.requests.length > REQUEST_CAP) s.requests = s.requests.slice(-REQUEST_CAP)
    s.lastSurface = surface
  }
  if (u && s.stepTokens) s.stepTokens.tokens += u.tokens
  s.open = null
}

function applyChunk(open, chunk, time) {
  if (!isRecord(chunk) || typeof chunk.type !== 'string') return
  if (chunk.type === 'usage') {
    open.usage = normalizeUsage(chunk.usage)
    return
  }
  if (!['reasoning-delta', 'text-delta', 'tool-call-delta'].includes(chunk.type)) return
  if (!(typeof chunk.text === 'string' && chunk.text.length) && !(typeof chunk.argumentsDelta === 'string' && chunk.argumentsDelta.length) && !chunk.name) return
  open.first ??= time
  open.lastContentAt = time
  if (chunk.type === 'reasoning-delta') {
    open.reasoningFirst ??= time
    open.reasoningLast = time
  }
}

function applyStream(open, stream) {
  if (!open || !Array.isArray(stream)) return
  for (const rec of stream) {
    if (!isRecord(rec) || typeof rec.type !== 'string') continue
    if (rec.type === 'chunk') {
      applyChunk(open, rec.chunk, rec.time)
      continue
    }
    const parts = rec.type === 'tool-call-chunks' ? rec.args : rec.texts
    const gaps = rec.dt
    if (!Array.isArray(parts) || !parts.length || !parts.every((p) => typeof p === 'string')
      || !Array.isArray(gaps) || gaps.length !== parts.length - 1 || !gaps.every(Number.isSafeInteger)
      || !Number.isSafeInteger(rec.time0)) continue
    let time = rec.time0
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) time += gaps[i - 1]
      if (rec.type === 'reasoning-chunks') applyChunk(open, { type: 'reasoning-delta', text: parts[i] }, time)
      else if (rec.type === 'text-chunks') applyChunk(open, { type: 'text-delta', text: parts[i] }, time)
      else if (rec.type === 'tool-call-chunks') applyChunk(open, { type: 'tool-call-delta', argumentsDelta: parts[i], name: rec.name }, time)
    }
  }
}

const INTERESTING = new Set([
  'request/header', 'request/context', 'user/message', 'system/message', 'developer/message',
  'turn/start', 'step/start', 'assistant/attempt', 'assistant/message',
  'llm/retry', 'tool/call', 'tool/result', 'step/end', 'turn/end',
])
const NO_TURN_GUARD = new Set(['request/header', 'request/context', 'user/message', 'system/message'])
const NO_STEP_GUARD = new Set(['request/header', 'request/context', 'user/message', 'system/message', 'developer/message', 'turn/start', 'turn/end'])

export function reduceEvent(state, event) {
  if (!isRecord(event) || !INTERESTING.has(event.type) || !isCount(event.seq) || !Number.isFinite(event.time) || !isRecord(event.data)) return state
  if (event.seq <= state.seq) return state
  const d = event.data
  const isSurface = SURFACE_TYPES.has(event.type)
  if (event.seq < state.skip && event.type !== 'request/header') {
    if (!isSurface || state.surfacePartial) return state
    const marked = structuredClone(state)
    marked.surfacePartial = true
    return marked
  }
  const passesGuards =
    (NO_TURN_GUARD.has(event.type) || isCount(d.turn))
    && (NO_STEP_GUARD.has(event.type) || isCount(d.step))
    && ((event.type !== 'assistant/attempt' && event.type !== 'assistant/message') || d.stream === undefined || Array.isArray(d.stream))
    && (event.type !== 'assistant/attempt' || (Boolean(state.open) && state.open.turn === d.turn && state.open.step === d.step))
  if (!passesGuards && !isSurface) return state
  const s = structuredClone(state)
  s.seq = event.seq
  s.updatedAt = event.time
  const surfaceBefore = isSurface ? surfaceTotals(s) : null
  if (isSurface) applySurface(s, event)
  if (!passesGuards) return s

  if (event.type === 'request/header') {
    s.surface.tools = priceTools(d.header)
    const config = d.header?.config
    if (typeof config?.provider === 'string' && typeof config.model === 'string') {
      const effort = typeof config.reasoningEffort === 'string' ? config.reasoningEffort : null
      s.route = { provider: config.provider, model: config.model, ...(effort ? { effort } : {}) }
      if (s.open) s.open.route = { ...s.route }
      if (s.turn) s.turn.route = { ...s.route }
    }
  } else if (event.type === 'request/context') {
    if (isCount(d.contextWindow)) s.contextWindow = d.contextWindow
    const provider = typeof d.provider === 'string' ? d.provider : null
    const model = typeof d.model === 'string' ? d.model : null
    if (provider !== null && model !== null) {
      s.route = { provider, model, ...(s.route.effort ? { effort: s.route.effort } : {}) }
    }
  } else if (event.type === 'user/message') {
    s.previousFailure = null
    if (d.source?.kind === 'user') s.prompts++
  } else if (event.type === 'turn/start') {
    if (s.open) settle(s, event.time, null, null)
    s.turn = { number: d.turn, startedAt: event.time, endedAt: null, steps: 0, stats: emptyStats(), route: { ...s.route } }
    s.previousFailure = null
    s.tools = []
    s.stepTokens = null
    s.stepCalls = []
  } else if (event.type === 'step/start') {
    if (s.open) settle(s, event.time, null, null)
    if (s.stepTokens && s.turn && s.stepTokens.turn === s.turn.number) flushStepCalls(s, s.stepTokens.turn, s.stepTokens.step)
    begin(s, d, event.time)
    if (s.turn) s.turn.steps++
    s.stepTokens = { turn: d.turn, step: d.step, tokens: 0 }
  } else if (event.type === 'assistant/attempt') {
    applyStream(s.open, d.stream)
  } else if (event.type === 'assistant/message') {
    if (s.open?.turn === d.turn && s.open.step === d.step) {
      applyStream(s.open, d.stream)
      settle(s, event.time, d.usage, d.message?.source, surfaceBefore)
    }
  } else if (event.type === 'llm/retry') {
    if (s.open?.turn === d.turn && s.open.step === d.step) {
      settle(s, event.time, null, null)
      for (const b of books(s)) b.retries++
      begin(s, d, event.time, true)
    }
  } else if (event.type === 'tool/call') {
    const id = d.callId
    const name = d.name
    if (typeof id === 'string' && typeof name === 'string' && !s.tools.some((t) => t.id === id)) {
      s.tools.push({ id, name, start: event.time, seq: event.seq, step: d.step, route: { ...s.route }, signature: signatureOf(name, d.arguments) })
      for (const b of books(s)) b.tools++
      toolStatRow(s, name).calls++
      if (s.stepCalls.length < TURN_LOG_CAP) s.stepCalls.push({ name })
    }
  } else if (event.type === 'tool/result') {
    const block = d.message?.content?.find?.((b) => b?.type === 'tool-result')
    const id = block?.toolCallId ?? d.message?.source?.callId
    const index = s.tools.findIndex((t) => t.id === id)
    if (index >= 0) {
      const t = s.tools.splice(index, 1)[0]
      const failed = block?.isError === true || isRecord(d.error)
      const dur = elapsed(t.start, event.time)
      for (const b of books(s, t.route)) {
        b.toolMs += dur
        b.toolErrors += Number(failed)
        if (t.name === 'bash') b.bashMs = (b.bashMs ?? 0) + dur
      }
      const stat = toolStatRow(s, t.name)
      const resultChars = block ? textLengthOf(block.content) : 0
      stat.toolMs += dur
      stat.errors += Number(failed)
      stat.resultChars += resultChars
      const resultHash = block ? fingerprint({ content: block.content, isError: failed, code: d.error?.code ?? null }) : null
      const prev = s.previousFailure
      if (failed && t.signature && resultHash) {
        const same = prev?.signature === t.signature && prev?.resultHash === resultHash && prev?.turn === d.turn
        const failure = {
          signature: t.signature,
          resultHash,
          turn: d.turn,
          seqs: [...(same ? prev.seqs : []), t.seq].slice(-10),
          steps: [...(same ? prev.steps : []), t.step].slice(-10),
        }
        s.previousFailure = failure
        if (failure.seqs.length >= 3) {
          const id = `repeat:${d.turn}:${t.signature.slice(0, 16)}`
          const finding = {
            id,
            kind: 'repeated-failure',
            turn: d.turn,
            tool: t.name,
            count: failure.seqs.length,
            seqs: failure.seqs,
            steps: failure.steps,
            title: `第 ${d.turn} 轮 · 同一操作连续失败 ${failure.seqs.length} 次`,
            detail: '参数与错误结果指纹相同；这是重复失败证据，不是确定的空转或质量判决。',
          }
          const old = s.findings.findIndex((f) => f.id === id)
          if (old >= 0) s.findings[old] = finding
          else {
            s.findingCount++
            s.findings.push(finding)
            s.findings = s.findings.slice(-30)
          }
        }
      } else {
        s.previousFailure = null
      }
    }
  } else if (event.type === 'step/end') {
    if (s.open?.turn === d.turn && s.open.step === d.step) settle(s, event.time, null, null)
    flushStepCalls(s, d.turn, d.step)
  } else if (event.type === 'turn/end') {
    if (s.open) settle(s, event.time, null, null)
    if (s.stepCalls.length && s.stepTokens && s.stepTokens.turn === d.turn) {
      flushStepCalls(s, s.stepTokens.turn, s.stepTokens.step)
    }
    if (s.turn) {
      s.turn.endedAt = event.time
      s.turns.push({
        n: s.turn.number, start: s.turn.startedAt, end: event.time,
        tokens: s.turn.stats.tokens, tools: s.turn.stats.tools, calls: s.turn.stats.calls,
      })
      if (s.turns.length > TURN_LOG_CAP) s.turns.splice(0, s.turns.length - TURN_LOG_CAP)
    }
    s.tools = []
    s.previousFailure = null
  }
  return s
}

const wireCache = new WeakMap()

function buildView(s) {
  return {
    version: s.version,
    sessionId: s.sessionId,
    seq: s.seq,
    updatedAt: s.updatedAt,
    totals: s.totals,
    models: s.models,
    days: s.days,
    turn: s.turn,
    pending: s.open ? {
      turn: s.open.turn, step: s.open.step, start: s.open.start,
      reasoningFirst: s.open.reasoningFirst, reasoningLast: s.open.reasoningLast,
      lastContentAt: s.open.lastContentAt,
    } : null,
    findings: s.findings,
    findingCount: s.findingCount,
    context: {
      window: s.contextWindow,
      surface: { ...s.surface, total: surfaceTotal(s.surface), partial: s.surfacePartial },
      projected: surfaceTotal(s.surface),
    },
    requests: s.requests,
    cwd: s.cwd,
    preset: s.preset,
    prompts: s.prompts,
    toolStats: s.toolStats,
    skillStats: s.skillStats,
    turns: s.turns,
  }
}

export function viewOf(s) {
  let wire = wireCache.get(s)
  if (wire === undefined) {
    wire = buildView(s)
    wireCache.set(s, wire)
  }
  return wire
}

/** Local midnight of the first day in a window of `days` calendar days ending today. */
export function rangeCutoff(nowMs, days) {
  const n = Math.max(1, Math.floor(days) || 1)
  const cursor = new Date(nowMs)
  cursor.setHours(0, 0, 0, 0)
  cursor.setDate(cursor.getDate() - (n - 1))
  return cursor.getTime()
}

/** Inclusive local calendar days from earliestMs through nowMs, capped. */
export function calendarSpanDays(earliestMs, nowMs, cap = 365) {
  const cursor = new Date(earliestMs)
  cursor.setHours(0, 0, 0, 0)
  const end = new Date(nowMs)
  end.setHours(0, 0, 0, 0)
  const limit = Math.max(1, Math.floor(cap) || 1)
  let n = 1
  while (cursor < end && n < limit) {
    cursor.setDate(cursor.getDate() + 1)
    n++
  }
  return n
}

/** Cross-session per-tool aggregation. */
export function mergeTools(views) {
  const map = new Map()
  for (const view of views) {
    for (const t of view.toolStats ?? []) {
      if (!t || typeof t.name !== 'string') continue
      let row = map.get(t.name)
      if (!row) {
        row = { name: t.name, calls: 0, errors: 0, toolMs: 0, stepTokens: 0, resultChars: 0, sessions: 0 }
        map.set(t.name, row)
      }
      row.sessions++
      for (const k of ['calls', 'errors', 'toolMs', 'stepTokens', 'resultChars']) {
        if (Number.isFinite(t[k])) row[k] += t[k]
      }
    }
  }
  return [...map.values()].sort((a, b) => b.errors - a.errors || b.toolMs - a.toolMs || b.calls - a.calls)
}

const routeLabel = (route) => `${route?.provider || 'unknown'}/${route?.model || 'unknown'}`

/**
 * Build the range-scoped diagnostics summary from projected session rows.
 * @param {Array<{sessionId:string, value:any, error?:string, updatedAt?:number, cwd?:string|null}>} rows
 * @param {{now?:number, range?:string, total?:number}} options
 */
export function buildDiagnosticsSummary(rows, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const range = RANGES.includes(String(options.range)) ? String(options.range) : '30'
  const totalSessions = Number.isFinite(options.total) ? options.total : rows.length

  const earliest = rows.reduce((min, row) => {
    if (!row.value) return min
    const turns = Array.isArray(row.value.turns) ? row.value.turns : []
    const firstTurn = turns.length ? Math.min(...turns.map((turn) => turn.start)) : null
    const candidates = [row.updatedAt, firstTurn].filter((time) => Number.isFinite(time) && time > 0)
    return candidates.length ? Math.min(min, ...candidates) : min
  }, now)

  const days = range === 'all' ? calendarSpanDays(earliest, now, 365) : range === '1' ? 1 : Number(range)
  const cutoff = range === 'all' ? 0 : rangeCutoff(now, days)
  const validRows = rows.filter((row) => row.value && (!row.updatedAt || row.updatedAt >= cutoff))
  const validViews = validRows.map((row) => row.value)

  let totalToolErrors = 0
  let totalRetries = 0
  for (const view of validViews) {
    totalToolErrors += zero(view.totals?.toolErrors)
    totalRetries += zero(view.totals?.retries)
  }

  const errorSessions = validRows
    .filter((row) => zero(row.value?.totals?.toolErrors) > 0 || zero(row.value?.totals?.retries) > 0)
    .sort((left, right) => {
      const scoreA = zero(left.value.totals.toolErrors) * 100 + zero(left.value.totals.retries)
      const scoreB = zero(right.value.totals.toolErrors) * 100 + zero(right.value.totals.retries)
      return scoreB - scoreA || (right.updatedAt || 0) - (left.updatedAt || 0)
    })
    .slice(0, 20)
    .map((row) => ({
      sessionId: row.sessionId,
      model: row.value.models?.[0] ? routeLabel(row.value.models[0]) : '',
      toolErrors: zero(row.value.totals.toolErrors),
      retries: zero(row.value.totals.retries),
      tokens: zero(row.value.totals.tokens),
      updatedAt: row.updatedAt || row.value.updatedAt || 0,
    }))

  const toolErrors = mergeTools(validViews)
    .filter((tool) => zero(tool.errors) > 0)
    .slice(0, 20)

  const findings = []
  for (const row of validRows) {
    for (const finding of row.value.findings ?? []) {
      findings.push({
        sessionId: row.sessionId,
        id: finding.id,
        kind: finding.kind,
        turn: finding.turn,
        tool: finding.tool || '',
        count: Number.isSafeInteger(finding.count) ? finding.count : (Array.isArray(finding.seqs) ? finding.seqs.length : 0),
        title: finding.title,
        detail: finding.detail,
        updatedAt: row.updatedAt || row.value.updatedAt || 0,
      })
    }
  }
  findings.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  const trimmedFindings = findings.slice(0, 20)

  return {
    range,
    generatedAt: now,
    totalSessions,
    validSessions: validRows.length,
    totals: {
      errorSessions: errorSessions.length,
      toolErrors: totalToolErrors,
      retries: totalRetries,
      findings: findings.length,
    },
    errorSessions,
    toolErrors,
    findings: trimmedFindings,
  }
}
