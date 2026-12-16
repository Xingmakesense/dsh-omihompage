/**
 * diagnostics-card: verifies the homepage Diagnostics card preview, expanded
 * troubleshooting workbench, inline SVGs, bilingual zh/en parity, and the
 * diagnose / repair / details interactive flows.
 *
 * Run: node test/diagnostics-card.mjs
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createUiPrimitives } from './ui-primitives-stub.mjs'

let checks = 0
const ok = (v, m) => { checks += 1; assert.ok(v, m) }
const is = (a, b, m) => { checks += 1; assert.equal(a, b, m) }
const same = (a, b, m) => { checks += 1; assert.deepEqual(a, b, m) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Minimal React shim matching hygiene-card.mjs
const Fragment = Symbol('Fragment')
const instances = new Map()
let current = null
let queuedEffects = []
let rerenderRequested = false

function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false
  return true
}
function flatten(items, out) {
  for (const item of items) {
    if (Array.isArray(item)) flatten(item, out)
    else if (item !== null && item !== undefined && item !== false && item !== true) out.push(item)
  }
  return out
}
function createElement(type, props, ...children) {
  const flat = flatten(children, [])
  const merged = Object.assign({}, props)
  if (flat.length === 1) merged.children = flat[0]
  else if (flat.length > 1) merged.children = flat
  if (type === Fragment) return flat
  if (typeof type === 'function') {
    const parent = current
    const idx = parent ? (parent.childSeq += 1) : 0
    const path = (parent ? parent.path : '') + '/' + (type.name || 'anon') + '#' + (merged.key !== undefined ? merged.key : idx)
    let inst = instances.get(path)
    if (!inst) { inst = { path, hooks: [], effects: [], cleanups: [] }; instances.set(path, inst) }
    inst.cursor = 0
    inst.childSeq = 0
    current = inst
    try { return type(merged) } finally { current = parent }
  }
  return { tag: String(type), props: merged, children: flat }
}
const React = {
  Fragment,
  createElement,
  useState(initial) {
    const inst = current
    const i = inst.cursor++
    if (!(i in inst.hooks)) inst.hooks[i] = typeof initial === 'function' ? initial() : initial
    const set = (next) => {
      const val = typeof next === 'function' ? next(inst.hooks[i]) : next
      if (!Object.is(val, inst.hooks[i])) { inst.hooks[i] = val; rerenderRequested = true }
    }
    return [inst.hooks[i], set]
  },
  useRef(initial) {
    const inst = current
    const i = inst.cursor++
    if (!(i in inst.hooks)) inst.hooks[i] = { current: initial }
    return inst.hooks[i]
  },
  useMemo(fn, deps) {
    const inst = current
    const i = inst.cursor++
    const prev = inst.hooks[i]
    if (!prev || !sameDeps(prev.deps, deps)) inst.hooks[i] = { value: fn(), deps }
    return inst.hooks[i].value
  },
  useCallback(fn, deps) { return React.useMemo(() => fn, deps) },
  useEffect(fn, deps) {
    const inst = current
    const i = inst.cursor++
    const prev = inst.hooks[i]
    if (!prev || !sameDeps(prev.deps, deps)) {
      inst.hooks[i] = { deps }
      queuedEffects.push({ inst, i, fn })
    }
  },
  useSyncExternalStore(sub, get) { return get() },
}

async function settle(renderFn) {
  let tree = null
  for (let pass = 0; pass < 10; pass += 1) {
    rerenderRequested = false
    queuedEffects = []
    current = { path: 'root', childSeq: 0 }
    tree = renderFn()
    current = null
    const fx = queuedEffects.slice()
    queuedEffects = []
    for (const item of fx) {
      if (typeof item.inst.cleanups[item.i] === 'function') item.inst.cleanups[item.i]()
      item.inst.cleanups[item.i] = item.fn()
    }
    await sleep(10)
    if (!rerenderRequested && queuedEffects.length === 0) break
  }
  return tree
}

function walk(node, out = []) {
  if (!node) return out
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out }
  if (typeof node === 'object' && node.tag) {
    out.push(node)
    if (Array.isArray(node.children)) node.children.forEach((c) => walk(c, out))
  }
  return out
}
function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object' && Array.isArray(node.children)) return node.children.map(textOf).join('')
  return ''
}

// Load built client bundle
const realSetInterval = globalThis.setInterval
globalThis.setInterval = () => 0
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {} }
globalThis.document = globalThis.document || { head: { appendChild() {} }, getElementById: () => null, createElement: () => ({}) }

let bundle = null
globalThis.window.__ModuleLoader__ = {
  load(entry) {
    if (entry.id !== 'dsh-omihompage') return
    bundle = entry.factory((id) => {
      if (id === 'react') return React
      if (id === '@deepseek-ai/dsh-client-ui-primitives') return createUiPrimitives(React)
      return {}
    })
  },
}
const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
new Function(source)()

// Mount plugin with mock remote
const calls = []
let diagDoc = {
  projectionAvailable: true,
  range: '30',
  generatedAt: Date.now(),
  totalSessions: 6,
  validSessions: 5,
  totals: { errorSessions: 1, toolErrors: 3, retries: 2, findings: 1, modelFailures: 1 },
  errorSessions: [{ sessionId: 'sess-err-1', model: 'deepseek/deepseek-chat', toolErrors: 3, retries: 2, tokens: 1200, updatedAt: Date.now() }],
  toolErrors: [{ name: 'bash', calls: 10, errors: 3, sessions: 1, toolMs: 500 }],
  failures: [{ id: 'mf-1', sessionId: 'sess-err-1', kind: 'halt', code: 'QUOTA', detail: 'insufficient balance', at: Date.now() }],
  findings: [{ sessionId: 'sess-err-1', id: 'repeat:1:abc', kind: 'repeated-failure', turn: 1, count: 3, title: 'repeat', detail: 'same error' }],
}
const TOKEN = 'a'.repeat(64)
let dicts = { zh: {}, en: {} }
const mockCtx = {
  slots: {
    inject(name, cb) { cb(); return () => {} },
    register() { return () => {} },
  },
  locale: {
    register(namespace, incoming) {
      if (incoming && incoming.zh) Object.assign(dicts.zh, incoming.zh)
      if (incoming && incoming.en) Object.assign(dicts.en, incoming.en)
      return () => {}
    },
    bind() {
      return (key, params) => {
        let str = dicts.zh[key] !== undefined ? dicts.zh[key] : key
        if (params) for (const [k, v] of Object.entries(params)) str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(v))
        return str
      }
    },
  },
  connection: {
    rpc: {
      async call(_path, endpoint, payload) {
        calls.push({ endpoint, payload })
        if (endpoint === 'homepage/diagnostics') return { ok: true, value: diagDoc }
        if (endpoint === 'homepage/diagnosticsDiagnose') {
          return { ok: true, value: { code: 'ready', sessionId: payload.args.options.sessionId, repairable: true, repaired: false, token: TOKEN, count: 2, reason: 'legacy sources', advice: 'safe repair' } }
        }
        if (endpoint === 'homepage/diagnosticsRepair') {
          return { ok: true, value: { code: 'repaired', sessionId: payload.args.options.sessionId, repairable: false, repaired: true, token: '', count: 2, reason: 'done', advice: 'preserved' } }
        }
        if (endpoint === 'homepage/diagnosticsDetails') {
          return { ok: true, value: { items: [{ sessionId: payload.args.options.sessionIds[0], turnCount: 4, path: 'session.v3.jsonl', error: '' }] } }
        }
        return { ok: true, value: {} }
      },
    },
  },
  get() { return undefined },
  effect(fn) { const cleanup = fn(); return typeof cleanup === 'function' ? cleanup : () => {} },
}
bundle.apply(mockCtx)

try {
  const surface = globalThis.__DSH_HOMEPAGE__
  const card = surface.get('diagnostics')
  ok(card, 'diagnostics card is registered on the homepage wall')
  is(card.shipped, true, 'diagnostics card is shipped')

  // Dictionary parity
  const zhKeys = Object.keys(card.dict.zh).sort()
  const enKeys = Object.keys(card.dict.en).sort()
  same(zhKeys, enKeys, 'diagnostics zh and en dictionaries have identical keys')
  ok(zhKeys.length >= 45, 'diagnostics dictionary covers full workbench')

  // Card icon is a clean 24x24 inline SVG
  const icon = bundle.ICONS.diagnostics(20)
  is(icon.tag, 'svg', 'diagnostics card icon is inline SVG')
  is(icon.props.viewBox, '0 0 24 24', 'diagnostics icon uses 24x24 viewBox')

  // Preview card renders metrics and SVGs
  const api = bundle.cardApi(card)
  const preview = await settle(() => card.content(api))
  const previewText = textOf(preview)
  ok(previewText.includes('1') && previewText.includes('3'), 'preview shows error session and tool error counts')
  ok(walk(preview).some((n) => n.tag === 'svg'), 'preview renders inline status SVG')

  // Expanded detail workbench
  instances.clear()
  let detailTree = await settle(() => card.detail(api))
  const detailText = textOf(detailTree)
  ok(detailText.includes('sess-err-1'), 'detail lists error session')
  ok(detailText.includes('bash'), 'detail lists tool error name')
  ok(detailText.includes('QUOTA'), 'detail lists model failure code')
  ok(detailText.includes('账户额度不足或已用完'), 'detail localizes model failure reason')
  ok(detailText.includes('第 1 轮'), 'detail renders repeated failure finding')
  ok(walk(detailTree).filter((n) => n.tag === 'svg').length >= 6, 'detail renders inline SVGs for all sections')

  // Click Diagnose on an error session row -> runs homepage/diagnosticsDiagnose and shows Repair button
  const diagButtons = walk(detailTree).filter((n) => n.tag === 'button' && textOf(n).includes('诊断') && !textOf(n).includes('排查'))
  ok(diagButtons.length >= 2, 'detail has Diagnose buttons')
  diagButtons[1].props.onClick()
  detailTree = await settle(() => card.detail(api))
  ok(calls.some((c) => c.endpoint === 'homepage/diagnosticsDiagnose' && c.payload.args.options.sessionId === 'sess-err-1'), 'Diagnose calls homepage/diagnosticsDiagnose')
  ok(textOf(detailTree).includes('可自动修复'), 'diagnosis result displays repairable status')

  // Click Repair button -> calls homepage/diagnosticsRepair with SHA-256 token
  const repairBtn = walk(detailTree).find((n) => n.tag === 'button' && textOf(n).includes('确认修复'))
  ok(repairBtn, 'repair button appears when diagnosis returns a token')
  repairBtn.props.onClick()
  detailTree = await settle(() => card.detail(api))
  ok(calls.some((c) => c.endpoint === 'homepage/diagnosticsRepair' && c.payload.args.options.token === TOKEN), 'Repair calls homepage/diagnosticsRepair with token')
  ok(textOf(detailTree).includes('repaired'), 'repair result displayed')

  // Click Details button -> calls homepage/diagnosticsDetails and renders basename + turn count
  const detailsBtn = walk(detailTree).find((n) => n.tag === 'button' && textOf(n).includes('查看详情'))
  ok(detailsBtn, 'details button exists')
  detailsBtn.props.onClick()
  detailTree = await settle(() => card.detail(api))
  ok(calls.some((c) => c.endpoint === 'homepage/diagnosticsDetails'), 'Details calls homepage/diagnosticsDetails')
  ok(textOf(detailTree).includes('session.v3.jsonl') && textOf(detailTree).includes('4'), 'details shows artifact basename and turn count')
} finally {
  globalThis.setInterval = realSetInterval
}

console.log('diagnostics-card: ' + checks + ' checks passed')
