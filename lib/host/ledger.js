/**
 * The balance ledger: real money, sampled from the DeepSeek account service
 * on demand and folded into per-day records under the storage directory.
 *
 * Nothing here runs in the background. A read happens when a card or the
 * model-facing tool asks for it; an installed-but-unused plugin performs no
 * Platform requests at all. Per-day spend is the drop between the day's
 * carried-over opening balance and its latest sample.
 *
 * @module dsh-omihompage/host/ledger
 */
import { ledgerPath, readJson, writeJson } from './storage.js'
import { messageOf, service } from './context.js'

const MICRO = 1000000
const DAY_KEEP = 180
const HISTORY_DAYS = 21
const MIN_SAMPLE_INTERVAL_MS = 15000


/**
 * Parse a decimal balance string into integer micro-units.
 * @param value - decimal string as the Platform reports it.
 * @returns integer micro-units, or null when the value is not a finite number.
 */
export function toUnits(value) {
  const parsed = Number(String(value).trim())
  return Number.isFinite(parsed) ? Math.round(parsed * MICRO) : null
}

/**
 * Render integer micro-units as a fixed two-decimal string.
 * @param units - integer micro-units.
 * @returns decimal string.
 */
export function fromUnits(units) { return (Number(units || 0) / MICRO).toFixed(2) }

/**
 * Render a Platform decimal as a plain two-decimal amount. The Platform states
 * balances as floats, so an empty dollar wallet arrives as `0E-16` and a real
 * one as `45.7165996400000000`; both need rounding before they reach a card.
 * A value Number() cannot read is passed through as stated rather than
 * disguised as zero.
 * @param value - decimal string as the Platform reports it.
 * @returns two-decimal display string, or the original text when unreadable.
 */
export function formatAmount(value) {
  const text = String(value === undefined || value === null ? '' : value).trim()
  if (text === '') return '0.00'
  const units = toUnits(text)
  return units === null ? text : fromUnits(units)
}

/** @returns the local calendar day key for an instant. */
export function dayKey(at) {
  const d = new Date(at)
  const pad = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

/** @returns the previous day key, used to carry an opening balance forward. */
export function previousDayKey(day) {
  const parts = String(day).split('-').map(Number)
  const d = new Date(parts[0], parts[1] - 1, parts[2])
  d.setDate(d.getDate() - 1)
  return dayKey(d.getTime())
}


/**
 * Fold one balance sample into the ledger, carrying the most recent known
 * balance forward as today's opening value so the first read of a day still
 * reports the spend that happened overnight.
 * @param ledger - ledger document, mutated in place.
 * @param wallets - recharge wallets as `{ currency, balance }`.
 * @param at - sample instant in milliseconds.
 * @returns the updated day record.
 */
export function applySample(ledger, wallets, at) {
  const days = ledger.days && typeof ledger.days === 'object' ? ledger.days : (ledger.days = {})
  const day = dayKey(at)
  let record = days[day]
  if (!record) {
    const open = {}
    let carriedFrom = null
    let cursor = previousDayKey(day)
    for (let step = 0; step < DAY_KEEP; step++) {
      const previous = days[cursor]
      if (previous && previous.last && Object.keys(previous.last).length > 0) {
        for (const [currency, units] of Object.entries(previous.last)) open[currency] = units
        carriedFrom = cursor
        break
      }
      cursor = previousDayKey(cursor)
    }
    record = { day: day, firstAt: at, lastAt: at, open: open, last: {}, carriedFrom: carriedFrom, samples: 0 }
  }
  for (const wallet of wallets) {
    if (!wallet || wallet.currency === undefined) continue
    const units = toUnits(wallet.balance)
    if (units === null) continue
    if (record.open[wallet.currency] === undefined) record.open[wallet.currency] = units
    record.last[wallet.currency] = units
  }
  record.lastAt = at
  record.samples = Number(record.samples || 0) + 1
  days[day] = record
  const keys = Object.keys(days).sort()
  for (const stale of keys.slice(0, Math.max(0, keys.length - DAY_KEEP))) delete days[stale]
  ledger.days = days
  ledger.version = 1
  ledger.updatedAt = at
  return record
}


/** @returns the primary currency of a day record: CNY when present, else the first known. */
export function primaryCurrency(record) {
  if (!record) return null
  const last = record.last || {}
  if (Object.prototype.hasOwnProperty.call(last, 'CNY')) return 'CNY'
  const keys = Object.keys(last)
  return keys.length > 0 ? keys[0] : null
}

/**
 * Read one day as spend and credit for its primary currency. Spend is the drop
 * from the opening balance; credit is a rise, which is a top-up rather than a
 * refund of spend, and is reported separately instead of hiding the drop.
 * @param record - one ledger day record.
 * @returns a serializable day summary.
 */
export function summarizeDay(record) {
  const currency = primaryCurrency(record)
  if (currency === null) {
    return { day: record.day, currency: null, spend: '0.00', credit: '0.00', open: null, last: null,
      openAt: record.firstAt, lastAt: record.lastAt, carriedFrom: record.carriedFrom || null,
      samples: Number(record.samples || 0), partial: true }
  }
  const open = record.open[currency]
  const last = record.last[currency]
  const delta = (open === undefined ? last : open) - last
  const spendUnits = delta > 0 ? delta : 0
  const creditUnits = delta < 0 ? -delta : 0
  return {
    day: record.day,
    currency: currency,
    spend: fromUnits(spendUnits),
    spendUnits: spendUnits,
    credit: fromUnits(creditUnits),
    creditUnits: creditUnits,
    open: fromUnits(open === undefined ? last : open),
    last: fromUnits(last),
    openAt: record.firstAt,
    lastAt: record.lastAt,
    carriedFrom: record.carriedFrom || null,
    samples: Number(record.samples || 0),
    // A day observed only once (or only by the carried-forward value) covers an
    // unknown window, so the client can label it as a lower bound.
    partial: Number(record.samples || 0) <= 1 && record.carriedFrom === null,
  }
}

// -------------------------------------------------------- account reads

/**
 * Resolve a service from the plugin context without making it a hard dependency.
 * @param ctx - plugin context.
 * @param key - service key.
 * @returns the service instance, or undefined when it is not mounted.
 */
// -------------------------------------------------------- account reads

/** @returns the client identity one account read carries. */
export function clientMetadata() {
  let locale = 'zh-CN'
  try { locale = Intl.DateTimeFormat().resolvedOptions().locale || locale } catch { /* keep the default */ }
  return {
    version: 'dsh-omihompage/0.0.1',
    locale: locale,
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
}

/**
 * Read the recharge wallets once.
 * @param ctx - plugin context.
 * @returns a discriminated read outcome; never throws.
 */
async function readBalance(ctx) {
  const account = service(ctx, 'deepseekAccount')
  if (!account || typeof account.getBalance !== 'function') {
    return { ok: false, reason: 'unavailable', message: 'deepseekAccount service is not mounted in this profile.' }
  }
  let view
  try { view = typeof account.getState === 'function' ? await account.getState() : undefined }
  catch (error) { return { ok: false, reason: 'state-failed', message: messageOf(error) } }
  const state = { status: view && view.status ? view.status : 'unknown', links: view && view.links ? view.links : null }
  if (view && view.status === 'signed-out') {
    return { ok: false, reason: 'signed-out', view: state, message: 'No DeepSeek account grant is stored.' }
  }
  let details
  try { details = await account.getBalance(clientMetadata()) }
  catch (error) { return { ok: false, reason: 'failed', view: state, message: messageOf(error) } }
  if (details === null) {
    return { ok: false, reason: 'no-grant', view: state, message: 'The account grant is absent or changed; sign in again.' }
  }
  if (details.status !== 'ready') {
    return { ok: false, reason: 'failed', view: state, message: 'Platform refused the balance query.' }
  }
  return { ok: true, view: state, wallets: details.value || [], bonusWallets: details.bonusWallets || [] }
}


// ------------------------------------------------------------- overview

/** @returns the ledger document, or an empty one. */
async function loadLedger() {
  const value = await readJson(ledgerPath(), null)
  if (!value || typeof value !== 'object' || !value.days || typeof value.days !== 'object') {
    return { version: 1, updatedAt: 0, days: {}, lastAttemptAt: 0, lastOutcome: null }
  }
  value.version = 1
  if (typeof value.lastAttemptAt !== 'number') value.lastAttemptAt = 0
  return value
}

/**
 * The account read currently in flight, shared by every concurrent on-demand
 * overview. A page that is closed never reaches this module: the plugin arms no
 * background account timer, so an idle instance performs no Platform reads.
 */
let balanceReadPending = null

/**
 * Sample the account, fold the result into the ledger and persist it.
 * @param ctx - plugin context.
 * @param force - bypass the minimum interval between Platform reads.
 * @returns the read outcome, with the ledger attached.
 */
export async function sample(ctx, force) {
  // Two card instances asking at the same moment (the wall preview and the
  // expanded page) share one read instead of spending two.
  if (!force && balanceReadPending !== null) return balanceReadPending
  const run = (async () => {
    const ledger = await loadLedger()
    const now = Date.now()
    if (!force && now - Number(ledger.lastAttemptAt || 0) < MIN_SAMPLE_INTERVAL_MS) {
      return { ledger: ledger, read: ledger.lastOutcome || null, sampled: false, at: Number(ledger.lastAttemptAt || 0) }
    }
    const read = await readBalance(ctx)
    ledger.lastAttemptAt = now
    ledger.lastOutcome = { ok: read.ok, reason: read.reason || null, message: read.message || null, view: read.view || null }
    if (read.ok) {
      applySample(ledger, read.wallets, now)
      ledger.wallet = read.wallets
      ledger.bonusWallets = read.bonusWallets
      ledger.walletAt = now
    }
    try { await writeJson(ledgerPath(), ledger) } catch { /* a failed cache write must not fail the read */ }
    return { ledger: ledger, read: read, sampled: true, at: now }
  })()
  if (force) return run
  balanceReadPending = run
  try {
    return await run
  } finally {
    if (balanceReadPending === run) balanceReadPending = null
  }
}

/**
 * Build the payload the token card renders.
 * @param ctx - plugin context.
 * @param options - `force` refreshes even inside the minimum interval.
 * @returns the overview document.
 */
export async function overview(ctx, options) {
  const wanted = Number(options && options.historyDays) || HISTORY_DAYS
  const result = await sample(ctx, Boolean(options && options.force))
  const ledger = result.ledger
  const days = Object.keys(ledger.days || {}).sort().reverse()
  const history = days.slice(0, Math.max(1, Math.min(90, wanted))).map((day) => summarizeDay(ledger.days[day]))
  const today = summarizeDay(ledger.days[dayKey(Date.now())] || {
    day: dayKey(Date.now()), firstAt: result.at, lastAt: result.at, open: {}, last: {}, samples: 0,
  })
  const wallets = Array.isArray(ledger.wallet) ? ledger.wallet : []
  const currency = today.currency || primaryCurrency(ledger.days[dayKey(Date.now())] || {}) ||
    (wallets.length > 0 ? wallets[0].currency : null)
  return {
    generatedAt: Date.now(),
    sampledAt: result.at,
    sampledNow: result.sampled,
    currency: currency,
    wallets: wallets.map((wallet) => {
      const raw = String(wallet.balance)
      return { currency: wallet.currency, balance: formatAmount(raw), raw: raw, units: toUnits(raw) }
    }),
    bonusWallets: (Array.isArray(ledger.bonusWallets) ? ledger.bonusWallets : []).map((wallet) => {
      const raw = String(wallet.balance)
      return { currency: wallet.currency, balance: formatAmount(raw), raw: raw }
    }),
    today: today,
    history: history,
    account: (result.read && result.read.view) || (ledger.lastOutcome && ledger.lastOutcome.view) || { status: 'unknown', links: null },
    error: result.read && !result.read.ok
      ? { reason: result.read.reason || 'failed', message: result.read.message || 'Balance read failed.' }
      : null,
    storage: ledgerPath(),
  }
}
