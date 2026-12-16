/**
 * Auto-continue card — official `agent/request-error` retry-policy override
 * and extra continuation control panel on the homepage, plus a lightweight
 * prominent continuation notice banner in `conversation.input.dock`.
 */

var h = kit.h
var React = kit.React
var UI = kit.UI
var ICONS = kit.ICONS
var runtime = kit.runtime
var defineCard = kit.defineCard
var useRemote = kit.useRemote
var useAnnounce = kit.useAnnounce
var remoteCall = kit.remoteCall
var publishReloader = kit.publishReloader
var pushToast = kit.pushToast
var onApply = kit.onApply
var serviceOf = kit.serviceOf

var ACCENT = '#3b82f6'
var STYLE_ID = 'dsh-omihompage-auto-continue-css'

function acSvg(size) {
  var children = Array.prototype.slice.call(arguments, 1)
  return h.apply(null, ['svg', {
    viewBox: '0 0 24 24',
    width: size || 16,
    height: size || 16,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }].concat(children))
}

var AC_ICONS = {
  repeat: function (size) {
    return acSvg(size,
      h('path', { d: 'M17 2.5 21 6.5 17 10.5' }),
      h('path', { d: 'M3 11.5v-1a4 4 0 0 1 4-4h14' }),
      h('path', { d: 'M7 21.5 3 17.5 7 13.5' }),
      h('path', { d: 'M21 12.5v1a4 4 0 0 1-4 4H3' }),
    )
  },
  bolt: function (size) {
    return acSvg(size,
      h('path', { d: 'M13 2.5 4.5 13.5h6.5L10 21.5l9.5-11h-6.5L13 2.5Z' }),
    )
  },
  shieldOff: function (size) {
    return acSvg(size,
      h('path', { d: 'M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z' }),
      h('path', { d: 'M9 9l6 6M15 9l-6 6' }),
    )
  },
  close: function (size) {
    return acSvg(size,
      h('path', { d: 'M6 6l12 12M18 6 6 18' }),
    )
  },
}

var AC_CSS = [
  '.ph-ac-detail{display:flex;flex-direction:column;gap:14px}',
  '.ph-ac-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px}',
  '.ph-ac-field{display:flex;flex-direction:column;gap:5px;padding:10px 12px;border-radius:12px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
  '.ph-ac-field label{font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary,#9aa4b2)}',
  '.ph-ac-field input[type="number"]{width:100%;box-sizing:border-box;padding:6px 9px;border-radius:8px;font:inherit;' +
    'font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#e6e6e6);' +
    'background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.18));border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14))}',
  '.ph-ac-field input[type="number"]:disabled{opacity:.48;cursor:not-allowed}',
  '.ph-ac-formula{padding:12px 14px;border-radius:12px;background:color-mix(in srgb,#3b82f6 8%,var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04)));' +
    'border:1px solid color-mix(in srgb,#3b82f6 28%,transparent);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
  '.ph-ac-formula-expr{font-family:var(--dsw-font-family-mono,ui-monospace,monospace);font-size:12px;color:var(--dsw-alias-label-secondary,#9aa4b2)}',
  '.ph-ac-formula-total{font-size:18px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#e6e6e6)}',
  '.ph-ac-switches{display:flex;flex-direction:column;gap:8px}',
  '.ph-ac-switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-radius:12px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
  '.ph-ac-switch-meta{display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.ph-ac-switch-title{font-size:12.5px;font-weight:600}',
  '.ph-ac-switch-desc{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa4b2);line-height:1.45}',
  '.ph-ac-codes{display:flex;flex-wrap:wrap;gap:6px}',
  '.ph-ac-events{display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto;scrollbar-width:thin}',
  '.ph-ac-event{display:flex;flex-direction:column;gap:3px;padding:8px 10px;border-radius:10px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
  '.ph-ac-event-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;font-weight:600}',
  '.ph-ac-event-detail{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa4b2);word-break:break-word;line-height:1.45}',
  '.ph-ac-dock{display:flex;flex-direction:column;gap:6px;width:100%;margin-bottom:6px;box-sizing:border-box}',
  '.ph-ac-banner{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:10px;font-size:12px;line-height:1.4;' +
    'background:color-mix(in srgb,#3b82f6 12%,var(--dsw-alias-bg-layer-1,#181a20));' +
    'border:1px solid color-mix(in srgb,#3b82f6 38%,transparent);color:var(--dsw-alias-label-primary,#e6e6e6)}',
  '.ph-ac-banner--warn{background:color-mix(in srgb,#d29922 14%,var(--dsw-alias-bg-layer-1,#181a20));border-color:color-mix(in srgb,#d29922 45%,transparent)}',
  '.ph-ac-banner--error{background:color-mix(in srgb,#e5484d 14%,var(--dsw-alias-bg-layer-1,#181a20));border-color:color-mix(in srgb,#e5484d 45%,transparent)}',
  '.ph-ac-banner-text{flex:1;min-width:0;word-break:break-word}',
  '.ph-ac-banner-close{border:0;background:transparent;color:inherit;opacity:.7;cursor:pointer;display:inline-flex;padding:2px;border-radius:6px}',
  '.ph-ac-banner-close:hover{opacity:1;background:rgba(255,255,255,.1)}',
].join('\n')

function ensureAcStyles() {
  if (typeof document === 'undefined' || !document.head) return
  if (document.getElementById(STYLE_ID)) return
  var el = document.createElement('style')
  el.id = STYLE_ID
  el.textContent = AC_CSS
  document.head.appendChild(el)
}

var QUOTA_TEXT_RE = /insufficient[ _-]?(?:balance|funds)|quota\s+(?:is\s+)?exhausted|usage\s+limit|free\s+quota|recharge|wallet|\u4f59\u989d\u4e0d\u8db3|\u989d\u5ea6(?:\u4e0d\u8db3|\u8017\u5c3d|\u5df2\u7528\u5b8c)|\u94b1\u5305\u4f59\u989d|\u5145\u503c\u540e\u7ee7\u7eed\u4f7f\u7528/i

var REASON_CODE_MAP = {
  TRANSPORT: 'card.autoContinue.reason.transport',
  TIMEOUT: 'card.autoContinue.reason.timeout',
  RATE_LIMIT: 'card.autoContinue.reason.rateLimit',
  SERVER: 'card.autoContinue.reason.server',
  EMPTY_RESPONSE: 'card.autoContinue.reason.emptyResponse',
  QUOTA: 'card.autoContinue.reason.quota',
  AUTH: 'card.autoContinue.reason.auth',
  AUTHENTICATION: 'card.autoContinue.reason.auth',
  UNAUTHORIZED: 'card.autoContinue.reason.auth',
  ACCOUNT: 'card.autoContinue.reason.account',
  SIGN_IN: 'card.autoContinue.reason.account',
  SIGNIN: 'card.autoContinue.reason.account',
  BAD_REQUEST: 'card.autoContinue.reason.badRequest',
  INVALID_REQUEST: 'card.autoContinue.reason.badRequest',
  UNKNOWN: 'card.autoContinue.reason.unknown',
}

function humanFailureReason(notice) {
  var code = String((notice && notice.code) || 'UNKNOWN').toUpperCase()
  var detail = String((notice && (notice.detail || notice.reason)) || '')
  if (QUOTA_TEXT_RE.test(detail)) {
    return runtime.t('card.autoContinue.reason.quota')
  }
  var key = REASON_CODE_MAP[code] || 'card.autoContinue.reason.fallback'
  return runtime.t(key)
}

function clampField(value, min, max, fallback) {
  var n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.floor(n)))
}

function calcTotal(cfg) {
  var provider = clampField(cfg && cfg.providerRetryMaxRetries, 0, 10, 3)
  var extra = clampField(cfg && cfg.maxAttempts, 1, 50, 6)
  return (1 + provider) * (1 + extra)
}

function formatTimeShort(ts) {
  if (!ts) return ''
  try {
    var d = new Date(ts)
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0')
  } catch (e) {
    return ''
  }
}

function AutoContinueContent(props) {
  ensureAcStyles()
  var api = props && props.api
  var paused = Boolean(api && api.paused)
  var remote = useRemote('homepage/autoContinueState', undefined, { interval: 15000, paused: paused })
  var t = runtime.t

  React.useEffect(function () {
    return publishReloader('auto-continue', function () { remote.reload() })
  }, [remote.reload])

  var data = remote.data || null
  var cfg = data && data.config ? data.config : null
  var activeNotices = (data && Array.isArray(data.activeNotices)) ? data.activeNotices : []
  var stats = (data && data.stats) ? data.stats : { providerRetries: 0, extraContinuations: 0, halted: 0, blocked: 0 }

  useAnnounce('auto-continue', React.useMemo(function () {
    return activeNotices.slice(0, 3).map(function (n) {
      return {
        id: n.id,
        level: n.kind === 'retry' ? 'warn' : 'error',
        text: '[' + String(n.code || 'UNKNOWN') + '] ' + humanFailureReason(n),
      }
    })
  }, [activeNotices]))

  if (!cfg && remote.loading) {
    return h('div', { className: 'ph-hero ph-hero--wait' },
      h('span', { className: 'ph-stat-hint' }, t('card.autoContinue.loading')),
    )
  }

  var enabled = cfg ? cfg.enabled !== false : true
  var total = cfg ? calcTotal(cfg) : 28
  var provider = cfg ? cfg.providerRetryMaxRetries : 3
  var extra = cfg ? cfg.maxAttempts : 6
  var delayMs = cfg ? cfg.delayMs : 1500
  var totalTriggered = (stats.providerRetries || 0) + (stats.extraContinuations || 0)

  return h('div', { className: 'ph-hero' },
    h('div', { className: 'ph-hero-main' },
      h('span', { className: 'ph-stat-label' }, t('card.autoContinue.maxTotalLabel')),
      h('span', { className: 'ph-stat-value' }, String(total) + ' ' + t('card.autoContinue.unit')),
      h('span', { className: 'ph-stat-hint' },
        t('card.autoContinue.brief')
          .replace('{provider}', String(provider))
          .replace('{extra}', String(extra))
          .replace('{delay}', String(delayMs)),
      ),
    ),
    h('div', { className: 'ph-hero-side' },
      h('div', { className: 'ph-hero-row' },
        h('span', { className: 'ph-chip ' + (enabled ? 'ph-chip--ok' : 'ph-chip--warn') },
          enabled ? t('card.autoContinue.on') : t('card.autoContinue.off'),
        ),
        totalTriggered > 0
          ? h('span', { className: 'ph-chip' }, t('card.autoContinue.triggered').replace('{n}', String(totalTriggered)))
          : null,
      ),
    ),
  )
}

function AutoContinueDetail(props) {
  ensureAcStyles()
  var api = props && props.api
  var paused = Boolean(api && api.paused)
  var remote = useRemote('homepage/autoContinueState', undefined, { interval: 5000, paused: paused })
  var t = runtime.t

  React.useEffect(function () {
    return publishReloader('auto-continue', function () { remote.reload() })
  }, [remote.reload])

  var data = remote.data || null
  var serverCfg = data && data.config ? data.config : null
  var draftState = React.useState(null)
  var draft = draftState[0]
  var setDraft = draftState[1]
  var savingState = React.useState(false)
  var saving = savingState[0]
  var setSaving = savingState[1]

  var serverSig = serverCfg ? JSON.stringify(serverCfg) : ''
  React.useEffect(function () {
    if (!serverCfg) return
    setDraft(function (prev) {
      if (!prev || prev._sig !== serverSig) {
        return {
          _sig: serverSig,
          enabled: serverCfg.enabled !== false,
          providerRetryMaxRetries: serverCfg.providerRetryMaxRetries,
          maxAttempts: serverCfg.maxAttempts,
          delayMs: serverCfg.delayMs,
          emitProminentError: serverCfg.emitProminentError !== false,
        }
      }
      return prev
    })
  }, [serverSig])

  var current = draft || {
    enabled: true,
    providerRetryMaxRetries: 3,
    maxAttempts: 6,
    delayMs: 1500,
    emitProminentError: true,
  }
  var total = calcTotal(current)
  var activeNotices = (data && Array.isArray(data.activeNotices)) ? data.activeNotices : []
  var recentEvents = (data && Array.isArray(data.recentEvents)) ? data.recentEvents : []
  var stats = (data && data.stats) ? data.stats : { providerRetries: 0, extraContinuations: 0, halted: 0, blocked: 0 }
  var retryableCodes = (serverCfg && Array.isArray(serverCfg.retryableCodes)) ? serverCfg.retryableCodes : []
  var blockedCodes = (serverCfg && Array.isArray(serverCfg.blockedCodes)) ? serverCfg.blockedCodes : []

  function patchDraft(key, val) {
    setDraft(function (prev) {
      var base = prev || current
      var next = Object.assign({}, base)
      next[key] = val
      return next
    })
  }

  function saveConfig(payload) {
    if (saving) return
    setSaving(true)
    remoteCall('homepage/autoContinueSave', { options: payload }).then(function () {
      pushToast(t('card.autoContinue.saved'), 'ok')
      remote.reload()
    }, function (err) {
      pushToast(t('card.autoContinue.saveFailed') + String(err && err.message ? err.message : err), 'error')
    }).finally(function () {
      setSaving(false)
    })
  }

  function clearNotices() {
    remoteCall('homepage/autoContinueDismiss', { options: { clearAll: true } }).then(function () {
      remote.reload()
    }, function () {})
  }

  return h('div', { className: 'ph-detail-block ph-ac-detail' },
    h('div', { className: 'ph-ac-switches' },
      h('div', { className: 'ph-ac-switch-row' },
        h('div', { className: 'ph-ac-switch-meta' },
          h('span', { className: 'ph-ac-switch-title' }, t('card.autoContinue.enableLabel')),
          h('span', { className: 'ph-ac-switch-desc' }, t('card.autoContinue.enableDesc')),
        ),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': current.enabled,
          className: 'ph-switch' + (current.enabled ? ' is-on' : ''),
          onClick: function () { patchDraft('enabled', !current.enabled) },
        },
          h('span', { className: 'ph-switch-track' }, h('span', { className: 'ph-switch-knob' })),
          h('span', null, current.enabled ? t('card.autoContinue.on') : t('card.autoContinue.off')),
        ),
      ),
      h('div', { className: 'ph-ac-switch-row' },
        h('div', { className: 'ph-ac-switch-meta' },
          h('span', { className: 'ph-ac-switch-title' }, t('card.autoContinue.prominentLabel')),
          h('span', { className: 'ph-ac-switch-desc' }, t('card.autoContinue.prominentDesc')),
        ),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': current.emitProminentError,
          className: 'ph-switch' + (current.emitProminentError ? ' is-on' : ''),
          onClick: function () { patchDraft('emitProminentError', !current.emitProminentError) },
        },
          h('span', { className: 'ph-switch-track' }, h('span', { className: 'ph-switch-knob' })),
          h('span', null, current.emitProminentError ? t('card.autoContinue.on') : t('card.autoContinue.off')),
        ),
      ),
    ),

    h('div', { className: 'ph-ac-grid' },
      h('div', { className: 'ph-ac-field' },
        h('label', null, t('card.autoContinue.providerRetries')),
        h('input', {
          type: 'number', min: 0, max: 10, step: 1,
          disabled: !current.enabled,
          value: current.providerRetryMaxRetries,
          onChange: function (e) { patchDraft('providerRetryMaxRetries', clampField(e.target.value, 0, 10, 0)) },
        }),
      ),
      h('div', { className: 'ph-ac-field' },
        h('label', null, t('card.autoContinue.extraRounds')),
        h('input', {
          type: 'number', min: 1, max: 50, step: 1,
          disabled: !current.enabled,
          value: current.maxAttempts,
          onChange: function (e) { patchDraft('maxAttempts', clampField(e.target.value, 1, 50, 1)) },
        }),
      ),
      h('div', { className: 'ph-ac-field' },
        h('label', null, t('card.autoContinue.delayMs')),
        h('input', {
          type: 'number', min: 0, max: 60000, step: 100,
          disabled: !current.enabled,
          value: current.delayMs,
          onChange: function (e) { patchDraft('delayMs', clampField(e.target.value, 0, 60000, 0)) },
        }),
      ),
    ),

    h('div', { className: 'ph-ac-formula' },
      h('div', null,
        h('div', { className: 'ph-stat-label' }, t('card.autoContinue.formulaTitle')),
        h('div', { className: 'ph-ac-formula-expr' },
          '(1 + ' + current.providerRetryMaxRetries + ') × (1 + ' + current.maxAttempts + ') = ' + total,
        ),
      ),
      h('div', { className: 'ph-ac-formula-total' }, String(total) + ' ' + t('card.autoContinue.unit')),
    ),

    h('div', { className: 'ph-actions' },
      h('button', {
        type: 'button',
        className: 'ph-btn ph-btn--primary',
        disabled: saving,
        onClick: function () {
          saveConfig({
            enabled: current.enabled,
            providerRetryMaxRetries: current.providerRetryMaxRetries,
            maxAttempts: current.maxAttempts,
            delayMs: current.delayMs,
            emitProminentError: current.emitProminentError,
          })
        },
      }, saving ? t('card.autoContinue.saving') : t('card.autoContinue.save')),
      h('button', {
        type: 'button',
        className: 'ph-btn',
        disabled: saving,
        onClick: function () { saveConfig({ reset: true }) },
      }, t('card.autoContinue.reset')),
      activeNotices.length > 0
        ? h('button', { type: 'button', className: 'ph-btn', onClick: clearNotices }, t('card.autoContinue.clearNotices'))
        : null,
    ),

    h('div', { className: 'ph-detail-stats' },
      h('div', { className: 'ph-stat' },
        h('span', { className: 'ph-stat-label' }, t('card.autoContinue.statProvider')),
        h('span', { className: 'ph-stat-value' }, String(stats.providerRetries || 0)),
      ),
      h('div', { className: 'ph-stat' },
        h('span', { className: 'ph-stat-label' }, t('card.autoContinue.statExtra')),
        h('span', { className: 'ph-stat-value' }, String(stats.extraContinuations || 0)),
      ),
      h('div', { className: 'ph-stat' },
        h('span', { className: 'ph-stat-label' }, t('card.autoContinue.statBlocked')),
        h('span', { className: 'ph-stat-value' }, String((stats.blocked || 0) + (stats.halted || 0))),
      ),
    ),

    h('div', { className: 'ph-section' },
      h('div', { className: 'ph-section-title' }, t('card.autoContinue.codesTitle')),
      h('div', { className: 'ph-ac-codes' },
        retryableCodes.map(function (c) {
          return h('span', { key: 'r-' + c, className: 'ph-chip ph-chip--ok' }, c)
        }),
        blockedCodes.slice(0, 6).map(function (c) {
          return h('span', { key: 'b-' + c, className: 'ph-chip ph-chip--error' }, '× ' + c)
        }),
      ),
    ),

    h('div', { className: 'ph-section' },
      h('div', { className: 'ph-section-title' }, t('card.autoContinue.eventsTitle')),
      recentEvents.length === 0
        ? h('p', { className: 'ph-note' }, t('card.autoContinue.noEvents'))
        : h('div', { className: 'ph-ac-events' },
          recentEvents.slice(0, 12).map(function (ev) {
            var chipCls = ev.kind === 'retry' ? 'ph-chip--warn' : 'ph-chip--error'
            var kindText = ev.kind === 'retry'
              ? (ev.phase === 'extra' ? t('card.autoContinue.phaseExtra') : t('card.autoContinue.phaseProvider')) +
                (ev.attempt && ev.max ? ' ' + ev.attempt + '/' + ev.max : '')
              : (ev.kind === 'halt' ? t('card.autoContinue.phaseHalt') : t('card.autoContinue.phaseBlocked'))
            return h('div', { key: ev.id, className: 'ph-ac-event' },
              h('div', { className: 'ph-ac-event-head' },
                h('span', { className: 'ph-chip ' + chipCls }, kindText),
                h('span', { className: 'ph-chip' }, String(ev.code || 'UNKNOWN')),
                h('span', null, humanFailureReason(ev)),
                h('span', { className: 'ph-stat-hint', style: { marginLeft: 'auto' } }, formatTimeShort(ev.at)),
              ),
              ev.detail ? h('div', { className: 'ph-ac-event-detail' }, ev.detail) : null,
            )
          }),
        ),
    ),
  )
}

/** Lightweight prominent notice banner mounted in `conversation.input.dock`. */
function AutoContinueDockBanner(props) {
  ensureAcStyles()
  var sessionId = props && props.sessionId ? String(props.sessionId) : ''
  var noticesState = React.useState([])
  var notices = noticesState[0]
  var setNotices = noticesState[1]
  var dismissedRef = React.useRef({})

  React.useEffect(function () {
    if (!sessionId) {
      setNotices([])
      return undefined
    }
    var alive = true
    var timer = null
    var tick = function () {
      if (!alive) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        timer = setTimeout(tick, 5000)
        return
      }
      remoteCall('homepage/autoContinueState').then(function (res) {
        if (!alive) return
        var list = (res && Array.isArray(res.activeNotices)) ? res.activeNotices : []
        var mine = list.filter(function (n) {
          return n && n.sessionId === sessionId && !dismissedRef.current[n.id]
        })
        setNotices(function (prev) {
          if (prev.length === mine.length && prev.every(function (p, i) { return p.id === mine[i].id && p.at === mine[i].at })) {
            return prev
          }
          return mine
        })
        timer = setTimeout(tick, mine.length > 0 ? 1800 : 6000)
      }, function () {
        if (alive) timer = setTimeout(tick, 8000)
      })
    }
    tick()
    return function () {
      alive = false
      if (timer !== null) clearTimeout(timer)
    }
  }, [sessionId])

  if (!sessionId || notices.length === 0) return null

  return h('div', { className: 'ph-ac-dock', 'data-omihompage-auto-continue-dock': '1' },
    notices.map(function (n) {
      var tone = n.kind === 'retry' ? 'ph-ac-banner--warn' : 'ph-ac-banner--error'
      var prefix = n.kind === 'retry'
        ? (n.phase === 'extra'
          ? runtime.t('card.autoContinue.phaseExtra') + ' ' + n.attempt + '/' + n.max
          : runtime.t('card.autoContinue.phaseProvider') + ' ' + n.attempt + '/' + n.max)
        : (n.kind === 'halt'
          ? runtime.t('card.autoContinue.phaseHalt')
          : runtime.t('card.autoContinue.phaseBlocked'))
      return h('div', { key: n.id, className: 'ph-ac-banner ' + tone, role: 'status' },
        AC_ICONS.repeat(14),
        h('span', { className: 'ph-ac-banner-text' },
          prefix + ' · [' + String(n.code || 'UNKNOWN') + '] ' + humanFailureReason(n),
        ),
        h('button', {
          type: 'button',
          className: 'ph-ac-banner-close',
          'aria-label': runtime.t('card.autoContinue.dismiss'),
          onClick: function () {
            dismissedRef.current[n.id] = true
            setNotices(function (prev) { return prev.filter(function (x) { return x.id !== n.id }) })
            void remoteCall('homepage/autoContinueDismiss', { options: { id: n.id } }).catch(function () {})
          },
        }, AC_ICONS.close(13)),
      )
    }),
  )
}

onApply(function (ctx) {
  var slots = serviceOf(ctx, 'slots')
  if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return
  try {
    var dispose = slots.inject('conversation.input.dock', function () {
      return slots.register({
        id: 'dsh-omihompage-auto-continue-dock',
        name: 'conversation.input.dock',
        order: -5,
        render: function (slotProps) {
          var sid = (slotProps && (slotProps.sessionId || (slotProps.session && slotProps.session.id))) || ''
          return h(AutoContinueDockBanner, { sessionId: sid })
        },
      })
    })
    if (typeof dispose === 'function' && typeof ctx.effect === 'function') {
      ctx.effect(function () { return dispose }, 'dsh-omihompage: auto-continue dock')
    }
  } catch (e) {
    // Non-fatal when the host does not expose conversation.input.dock.
  }
})

defineCard({
  id: 'auto-continue',
  shipped: true,
  order: 86,
  title: function () { return runtime.t('card.autoContinue.title') },
  subtitle: function () { return runtime.t('card.autoContinue.subtitle') },
  icon: 'repeat',
  accent: ACCENT,
  size: { w: 1, h: 1 },
  minSize: { w: 1, h: 1 },
  maxSize: { w: 2, h: 2 },
  texture: { icon: 'repeat', opacity: 5, size: 118, bleed: '-16%' },
  tags: ['retry', 'auto-continue', 'recovery'],
  content: function (api) { return h(AutoContinueContent, { api: api }) },
  detail: function (api) { return h(AutoContinueDetail, { api: api }) },
  dict: {
    zh: {
      'card.autoContinue.title': '自动续轮',
      'card.autoContinue.subtitle': '异常重试与续轮',
      'card.autoContinue.dismiss': '关闭提示',
      'card.autoContinue.reason.transport': '网络连接或传输中断',
      'card.autoContinue.reason.timeout': '模型请求超时',
      'card.autoContinue.reason.rateLimit': '模型服务暂时限流',
      'card.autoContinue.reason.server': '模型服务端暂时异常',
      'card.autoContinue.reason.emptyResponse': '模型未返回有效内容',
      'card.autoContinue.reason.quota': '账户额度不足或已用完',
      'card.autoContinue.reason.auth': '认证失败，请检查登录状态或 API Key',
      'card.autoContinue.reason.account': '账户或登录状态异常',
      'card.autoContinue.reason.badRequest': '请求参数不被当前模型接受',
      'card.autoContinue.reason.unknown': '未知模型请求错误',
      'card.autoContinue.reason.fallback': '模型请求失败',
      'card.autoContinue.loading': '读取续轮配置…',
      'card.autoContinue.maxTotalLabel': '单步最多尝试',
      'card.autoContinue.unit': '次',
      'card.autoContinue.brief': '重试 {provider} · 续轮 {extra} · {delay}ms',
      'card.autoContinue.on': '已开启',
      'card.autoContinue.off': '已关闭',
      'card.autoContinue.triggered': '已触发 {n} 次',
      'card.autoContinue.enableLabel': '启用自动续轮',
      'card.autoContinue.enableDesc': '通过官方 agent/request-error 钩子覆盖重试策略并在官方重试耗尽后自动续轮，不写入隐藏消息。',
      'card.autoContinue.prominentLabel': '显示续轮与异常提示',
      'card.autoContinue.prominentDesc': '在会话输入框上方和主页卡片显示重试进度、限流或不可重试故障原因。',
      'card.autoContinue.providerRetries': '单次请求重试次数 (0–10)',
      'card.autoContinue.extraRounds': '额外续轮次数 (1–50)',
      'card.autoContinue.delayMs': '续轮等待延迟 ms (0–60000)',
      'card.autoContinue.formulaTitle': '单步最多请求次数 = (1 + 单次重试) × (1 + 额外续轮)',
      'card.autoContinue.save': '保存配置',
      'card.autoContinue.saving': '保存中…',
      'card.autoContinue.saved': '自动续轮配置已保存',
      'card.autoContinue.saveFailed': '保存失败：',
      'card.autoContinue.reset': '恢复默认',
      'card.autoContinue.clearNotices': '清除当前提示',
      'card.autoContinue.statProvider': '单次重试',
      'card.autoContinue.statExtra': '额外续轮',
      'card.autoContinue.statBlocked': '拦截 / 达上限',
      'card.autoContinue.codesTitle': '故障码策略（绿色重试 / 红色直接中止）',
      'card.autoContinue.eventsTitle': '近期续轮与拦截记录',
      'card.autoContinue.noEvents': '当前会话期间暂无重试或拦截记录。',
      'card.autoContinue.phaseProvider': '单次重试',
      'card.autoContinue.phaseExtra': '额外续轮',
      'card.autoContinue.phaseHalt': '达上限中止',
      'card.autoContinue.phaseBlocked': '不可重试拦截',
    },
    en: {
      'card.autoContinue.title': 'Auto-Continue',
      'card.autoContinue.subtitle': 'Retry & continuation',
      'card.autoContinue.dismiss': 'Dismiss',
      'card.autoContinue.reason.transport': 'Network or transport interrupted',
      'card.autoContinue.reason.timeout': 'Model request timed out',
      'card.autoContinue.reason.rateLimit': 'Rate limited by model service',
      'card.autoContinue.reason.server': 'Temporary model server error',
      'card.autoContinue.reason.emptyResponse': 'Model returned an empty response',
      'card.autoContinue.reason.quota': 'Account quota or balance exhausted',
      'card.autoContinue.reason.auth': 'Authentication failed (check login or API key)',
      'card.autoContinue.reason.account': 'Account or sign-in issue',
      'card.autoContinue.reason.badRequest': 'Request rejected by model',
      'card.autoContinue.reason.unknown': 'Unknown model request error',
      'card.autoContinue.reason.fallback': 'Model request failed',
      'card.autoContinue.loading': 'Loading auto-continue…',
      'card.autoContinue.maxTotalLabel': 'Max attempts / step',
      'card.autoContinue.unit': 'reqs',
      'card.autoContinue.brief': 'retry {provider} · extra {extra} · {delay}ms',
      'card.autoContinue.on': 'Enabled',
      'card.autoContinue.off': 'Disabled',
      'card.autoContinue.triggered': '{n} triggered',
      'card.autoContinue.enableLabel': 'Enable auto-continue',
      'card.autoContinue.enableDesc': 'Overrides retryPolicy on the official agent/request-error hook and adds extra rounds without hidden messages.',
      'card.autoContinue.prominentLabel': 'Show continuation notices',
      'card.autoContinue.prominentDesc': 'Displays retry progress and non-retryable failure reasons above the composer and on this card.',
      'card.autoContinue.providerRetries': 'Provider retries per round (0–10)',
      'card.autoContinue.extraRounds': 'Extra continuation rounds (1–50)',
      'card.autoContinue.delayMs': 'Continuation delay ms (0–60000)',
      'card.autoContinue.formulaTitle': 'Max attempts per step = (1 + provider retries) × (1 + extra rounds)',
      'card.autoContinue.save': 'Save settings',
      'card.autoContinue.saving': 'Saving…',
      'card.autoContinue.saved': 'Auto-continue settings saved',
      'card.autoContinue.saveFailed': 'Save failed: ',
      'card.autoContinue.reset': 'Reset defaults',
      'card.autoContinue.clearNotices': 'Clear notices',
      'card.autoContinue.statProvider': 'Provider retries',
      'card.autoContinue.statExtra': 'Extra rounds',
      'card.autoContinue.statBlocked': 'Blocked / halted',
      'card.autoContinue.codesTitle': 'Error code policy (green retry / red abort)',
      'card.autoContinue.eventsTitle': 'Recent continuation & block events',
      'card.autoContinue.noEvents': 'No retries or blocks recorded in this session yet.',
      'card.autoContinue.phaseProvider': 'Retry',
      'card.autoContinue.phaseExtra': 'Extra round',
      'card.autoContinue.phaseHalt': 'Limit reached',
      'card.autoContinue.phaseBlocked': 'Blocked',
    },
  },
})
