/**
 * The diagnostics card — homepage troubleshooting workbench migrated from
 * dsh-cockpit.
 *
 * Brings error sessions, aggregated tool errors, model failure observations,
 * repeated-failure evidence, and session diagnosis/repair/details directly onto
 * the homepage wall. The host projection is lazy (installed only when this card
 * reads `homepage/diagnostics`), and every icon is a clean inline 24x24 SVG.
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
var sidebarServices = kit.sidebarServices

var ACCENT = '#e05260'
var STYLE_ID = 'dsh-omihompage-diagnostics-css'

function diagSvg(size) {
  var children = Array.prototype.slice.call(arguments, 1)
  return h.apply(null, ['svg', {
    viewBox: '0 0 24 24',
    width: size || 16,
    height: size || 16,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }].concat(children))
}

var DIAG_ICONS = {
  stethoscope: function (size) {
    return diagSvg(size,
      h('path', { d: 'M5 4v5a5 5 0 0 0 10 0V4' }),
      h('path', { d: 'M4 4h2M14 4h2' }),
      h('path', { d: 'M10 14v2a4 4 0 0 0 8 0v-2.5' }),
      h('circle', { cx: 18, cy: 11.5, r: 2 }),
    )
  },
  wrench: function (size) {
    return diagSvg(size,
      h('path', { d: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.1-3.1a5.5 5.5 0 0 1-7.4 7.4l-6.6 6.6a2.1 2.1 0 1 1-3-3l6.6-6.6a5.5 5.5 0 0 1 7.4-7.4l-3.1 3.1Z' }),
    )
  },
  bug: function (size) {
    return diagSvg(size,
      h('rect', { x: 8, y: 7, width: 8, height: 11, rx: 4 }),
      h('path', { d: 'M9.5 7V5.5a2.5 2.5 0 0 1 5 0V7' }),
      h('path', { d: 'M4 10h4M16 10h4M4 14h4M16 14h4M5.5 18l2.8-1.8M18.5 18l-2.8-1.8M8 12h8' }),
    )
  },
  activity: function (size) {
    return diagSvg(size,
      h('path', { d: 'M3 12h4l2.4-6.5L13.8 18l2.5-6H21' }),
    )
  },
  checkCircle: function (size) {
    return diagSvg(size,
      h('circle', { cx: 12, cy: 12, r: 9 }),
      h('path', { d: 'M8.2 12.4 10.8 15l5.2-5.6' }),
    )
  },
  alertTriangle: function (size) {
    return diagSvg(size,
      h('path', { d: 'M12 4.2 2.8 19.8h18.4L12 4.2Z' }),
      h('path', { d: 'M12 9.8v4.6M12 17.2v.01' }),
    )
  },
  docSearch: function (size) {
    return diagSvg(size,
      h('path', { d: 'M6 3.5h8l4 4v5.5' }),
      h('path', { d: 'M14 3.5v4h4' }),
      h('path', { d: 'M6 3.5v17h6.5' }),
      h('circle', { cx: 16.5, cy: 16.5, r: 2.8 }),
      h('path', { d: 'M18.6 18.6 20.8 20.8' }),
    )
  },
}

var DIAG_CSS = [
  '.ph-diag-card{display:flex;flex-direction:column;justify-content:space-between;gap:8px;height:100%;min-height:0}',
  '.ph-diag-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
  '.ph-diag-badge{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;line-height:1.4}',
  '.ph-diag-badge.is-ok{color:var(--dsw-alias-state-success-primary,#2ea043);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 12%,transparent)}',
  '.ph-diag-badge.is-warn{color:var(--dsw-alias-state-warn-primary,#d29922);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 14%,transparent)}',
  '.ph-diag-badge.is-err{color:var(--dsw-alias-state-error-primary,#e5484d);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 14%,transparent)}',
  '.ph-diag-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:auto}',
  '.ph-diag-metric{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-text-primary,#111) 4%,transparent)}',
  '.ph-diag-metric-num{font-size:18px;font-weight:700;line-height:1.15;font-variant-numeric:tabular-nums}',
  '.ph-diag-metric-num.is-err{color:var(--dsw-alias-state-error-primary,#e5484d)}',
  '.ph-diag-metric-num.is-warn{color:var(--dsw-alias-state-warn-primary,#d29922)}',
  '.ph-diag-metric-lbl{font-size:11px;color:var(--dsw-alias-text-secondary,#666);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ph-diag-detail{display:flex;flex-direction:column;gap:14px;padding:4px 0 18px}',
  '.ph-diag-toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
  '.ph-diag-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}',
  '.ph-diag-kpi{display:flex;flex-direction:column;gap:3px;padding:10px 12px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.16));background:color-mix(in srgb,var(--dsw-alias-text-primary,#111) 3%,transparent)}',
  '.ph-diag-kpi-top{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;color:var(--dsw-alias-text-secondary,#666)}',
  '.ph-diag-kpi-val{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}',
  '.ph-diag-section{display:flex;flex-direction:column;gap:10px;padding:13px 15px;border-radius:13px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.16));background:color-mix(in srgb,var(--dsw-alias-bg-layer2,transparent) 60%,transparent)}',
  '.ph-diag-sec-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
  '.ph-diag-sec-title{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:700}',
  '.ph-diag-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
  '.ph-diag-input{flex:1 1 220px;min-width:140px;padding:7px 10px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.24));background:var(--dsw-alias-bg-layer1,transparent);color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;outline:none;transition:border-color .12s ease}',
  '.ph-diag-input:focus{border-color:' + ACCENT + '}',
  '.ph-diag-hint{font-size:11.5px;color:var(--dsw-alias-text-secondary,#666);line-height:1.5}',
  '.ph-diag-box{display:flex;flex-direction:column;gap:5px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-text-primary,#111) 4%,transparent);font-size:12px;line-height:1.6}',
  '.ph-diag-box.is-err{color:var(--dsw-alias-state-error-primary,#e5484d);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 9%,transparent)}',
  '.ph-diag-box.is-ok{color:var(--dsw-alias-state-success-primary,#2ea043);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2ea043) 9%,transparent)}',
  '.ph-diag-list{display:flex;flex-direction:column}',
  '.ph-diag-row{display:flex;flex-direction:column;gap:4px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.12))}',
  '.ph-diag-row:last-child{border-bottom:none;padding-bottom:0}',
  '.ph-diag-row-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
  '.ph-diag-row-actions{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}',
  '.ph-diag-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;overflow-wrap:anywhere}',
  '.ph-diag-sub{font-size:11.5px;color:var(--dsw-alias-text-secondary,#666);overflow-wrap:anywhere;line-height:1.5}',
  '.ph-diag-empty{font-size:12px;color:var(--dsw-alias-text-secondary,#666);padding:4px 0}',
  '.ph-diag-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}',
].join('\n')

function ensureDiagStyles() {
  if (typeof document === 'undefined' || !document.head) return
  if (document.getElementById(STYLE_ID)) return
  var style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = DIAG_CSS
  document.head.appendChild(style)
}

/** Localized human-readable model failure reason (ported from dsh-cockpit). */
function failureReasonText(failure, t) {
  var code = String((failure && failure.code) || 'UNKNOWN').toUpperCase()
  var detail = String((failure && (failure.detail || failure.reason)) || '')
  if (/insufficient[ _-]?(?:balance|funds)|quota\s+(?:is\s+)?exhausted|usage\s+limit|free\s+quota|recharge|wallet|\u4f59\u989d\u4e0d\u8db3|\u989d\u5ea6(?:\u4e0d\u8db3|\u8017\u5c3d|\u5df2\u7528\u5b8c)|\u94b1\u5305\u4f59\u989d|\u5145\u503c\u540e\u7ee7\u7eed\u4f7f\u7528/i.test(detail)) {
    return t('diag.reason.QUOTA')
  }
  var known = {
    TRANSPORT: 'diag.reason.TRANSPORT',
    TIMEOUT: 'diag.reason.TIMEOUT',
    RATE_LIMIT: 'diag.reason.RATE_LIMIT',
    SERVER: 'diag.reason.SERVER',
    EMPTY_RESPONSE: 'diag.reason.EMPTY_RESPONSE',
    QUOTA: 'diag.reason.QUOTA',
    AUTH: 'diag.reason.AUTH',
    AUTHENTICATION: 'diag.reason.AUTH',
    UNAUTHORIZED: 'diag.reason.AUTH',
    ACCOUNT: 'diag.reason.ACCOUNT',
    SIGN_IN: 'diag.reason.ACCOUNT',
    SIGNIN: 'diag.reason.ACCOUNT',
    BAD_REQUEST: 'diag.reason.BAD_REQUEST',
    INVALID_REQUEST: 'diag.reason.BAD_REQUEST',
    UNKNOWN: 'diag.reason.UNKNOWN',
  }
  return t(known[code] || 'diag.reason.DEFAULT')
}

function errorMessageOf(error) {
  if (!error) return ''
  if (typeof error === 'string') return error
  if (typeof error.message === 'string') return error.message
  return String(error)
}

function summarizeDiagnostics(doc) {
  var d = doc && typeof doc === 'object' ? doc : null
  var totals = d && d.totals && typeof d.totals === 'object' ? d.totals : {}
  var errorSessions = Array.isArray(d && d.errorSessions) ? d.errorSessions : []
  var toolErrors = Array.isArray(d && d.toolErrors) ? d.toolErrors : []
  var failures = Array.isArray(d && d.failures) ? d.failures : []
  var findings = Array.isArray(d && d.findings) ? d.findings : []
  var errorSessionCount = Number.isFinite(totals.errorSessions) ? totals.errorSessions : errorSessions.length
  var toolErrorCount = Number.isFinite(totals.toolErrors) ? totals.toolErrors : 0
  var retryCount = Number.isFinite(totals.retries) ? totals.retries : 0
  var failureCount = Number.isFinite(totals.modelFailures) ? totals.modelFailures : failures.length
  var findingCount = Number.isFinite(totals.findings) ? totals.findings : findings.length
  return {
    projectionAvailable: d ? d.projectionAvailable !== false : true,
    totalSessions: Number.isFinite(d && d.totalSessions) ? d.totalSessions : 0,
    validSessions: Number.isFinite(d && d.validSessions) ? d.validSessions : 0,
    errorSessionCount: errorSessionCount,
    toolErrorCount: toolErrorCount,
    retryCount: retryCount,
    failureCount: failureCount,
    findingCount: findingCount,
    issueTotal: errorSessionCount + failureCount + findingCount,
    errorSessions: errorSessions,
    toolErrors: toolErrors,
    failures: failures,
    findings: findings,
  }
}

function DiagnosticsCard(props) {
  ensureDiagStyles()
  var api = props.api
  var t = props.t
  var paused = Boolean(api && api.paused)
  var req = useRemote('homepage/diagnostics', { options: { range: '30' } }, { paused: paused })

  React.useEffect(function () {
    return publishReloader('diagnostics', function () { return req.reload() })
  }, [req.reload])

  var s = summarizeDiagnostics(req.data)
  var hasIssues = s.toolErrorCount > 0 || s.failureCount > 0 || s.findingCount > 0 || s.errorSessionCount > 0
  var noticeKey = hasIssues ? (s.errorSessionCount + ':' + s.toolErrorCount + ':' + s.failureCount + ':' + s.findingCount) : ''
  useAnnounce(
    api,
    noticeKey,
    hasIssues ? {
      level: s.toolErrorCount > 0 || s.failureCount > 0 ? 'error' : 'warn',
      text: t('diag.notice.issues', { sessions: s.errorSessionCount, tools: s.toolErrorCount, failures: s.failureCount + s.findingCount }),
    } : null,
  )

  var badgeTone = req.error ? 'is-err' : !req.data ? 'is-warn' : hasIssues ? 'is-err' : 'is-ok'
  var badgeIcon = req.error || hasIssues ? DIAG_ICONS.alertTriangle(12) : DIAG_ICONS.checkCircle(12)
  var badgeText = req.error
    ? t('diag.status.error')
    : !req.data
      ? t('diag.status.loading')
      : !s.projectionAvailable
        ? t('diag.status.limited')
        : hasIssues
          ? t('diag.status.attention')
          : t('diag.status.healthy')

  return h('div', { className: 'ph-diag-card' },
    h('div', { className: 'ph-diag-head' },
      h('span', { className: 'ph-diag-badge ' + badgeTone }, badgeIcon, badgeText),
      req.data ? h('span', { className: 'ph-diag-sub' }, t('diag.preview.sessions', { count: s.validSessions })) : null,
    ),
    req.error
      ? h('div', { className: 'ph-diag-box is-err' }, errorMessageOf(req.error))
      : h('div', { className: 'ph-diag-metrics' },
        h('div', { className: 'ph-diag-metric' },
          h('span', { className: 'ph-diag-metric-num' + (s.errorSessionCount > 0 ? ' is-err' : '') }, String(s.errorSessionCount)),
          h('span', { className: 'ph-diag-metric-lbl' }, t('diag.metric.errorSessions')),
        ),
        h('div', { className: 'ph-diag-metric' },
          h('span', { className: 'ph-diag-metric-num' + (s.toolErrorCount > 0 ? ' is-warn' : '') }, String(s.toolErrorCount)),
          h('span', { className: 'ph-diag-metric-lbl' }, t('diag.metric.toolErrors')),
        ),
        h('div', { className: 'ph-diag-metric' },
          h('span', { className: 'ph-diag-metric-num' + ((s.failureCount + s.findingCount) > 0 ? ' is-err' : '') }, String(s.failureCount + s.findingCount)),
          h('span', { className: 'ph-diag-metric-lbl' }, t('diag.metric.alerts')),
        ),
      ),
  )
}

function DiagnosticsDetail(props) {
  ensureDiagStyles()
  var api = props.api
  var t = props.t
  var paused = Boolean(api && api.paused)
  var rangeState = React.useState('30')
  var range = rangeState[0]
  var setRange = rangeState[1]

  var req = useRemote('homepage/diagnostics', { options: { range: range } }, { paused: paused })

  React.useEffect(function () {
    return publishReloader('diagnostics', function () { return req.reload() })
  }, [req.reload])

  var targetState = React.useState('')
  var target = targetState[0]
  var setTarget = targetState[1]

  var diagState = React.useState({ phase: 'idle', value: null, error: '' })
  var diagnosis = diagState[0]
  var setDiagnosis = diagState[1]

  var repairState = React.useState({ phase: 'idle', value: null, error: '' })
  var repair = repairState[0]
  var setRepair = repairState[1]

  var detailsState = React.useState({ phase: 'idle', value: null, error: '' })
  var details = detailsState[0]
  var setDetails = detailsState[1]

  var runDiagnosis = function (sessionId) {
    var id = String(sessionId !== undefined ? sessionId : target).trim()
    if (!id) {
      setDiagnosis({ phase: 'error', value: null, error: t('diag.tool.noTarget') })
      return
    }
    if (id !== target) setTarget(id)
    setDiagnosis({ phase: 'running', value: null, error: '' })
    setRepair({ phase: 'idle', value: null, error: '' })
    remoteCall('homepage/diagnosticsDiagnose', { options: { sessionId: id } }).then(function (value) {
      setDiagnosis({ phase: 'ready', value: value, error: '' })
    }).catch(function (error) {
      setDiagnosis({ phase: 'error', value: null, error: errorMessageOf(error) })
    })
  }

  var runRepair = function () {
    var value = diagnosis.value
    if (!value || !value.sessionId || !value.token) return
    setRepair({ phase: 'running', value: null, error: '' })
    remoteCall('homepage/diagnosticsRepair', { options: { sessionId: value.sessionId, token: value.token } }).then(function (repaired) {
      setRepair({ phase: 'ready', value: repaired, error: '' })
      setDiagnosis({
        phase: 'ready',
        value: Object.assign({}, value, { token: '', repairable: false, repaired: repaired && repaired.repaired === true }),
        error: '',
      })
      if (repaired && repaired.repaired) {
        pushToast(t('diag.tool.repairSuccess'), 'info')
        void req.reload()
      }
    }).catch(function (error) {
      setRepair({ phase: 'error', value: null, error: errorMessageOf(error) })
    })
  }

  var runDetails = function (sessionId) {
    var id = String(sessionId !== undefined ? sessionId : target).trim()
    if (!id) {
      setDetails({ phase: 'error', value: null, error: t('diag.tool.noTarget') })
      return
    }
    if (id !== target) setTarget(id)
    setDetails({ phase: 'running', value: null, error: '' })
    remoteCall('homepage/diagnosticsDetails', { options: { sessionIds: [id] } }).then(function (value) {
      setDetails({ phase: 'ready', value: value, error: '' })
    }).catch(function (error) {
      setDetails({ phase: 'error', value: null, error: errorMessageOf(error) })
    })
  }

  var canOpenSession = Boolean(sidebarServices && sidebarServices.uiWorkspace && typeof sidebarServices.uiWorkspace.openSession === 'function')
  var openSession = function (id) {
    if (!canOpenSession || !id) return
    try { sidebarServices.uiWorkspace.openSession(id) } catch (error) { void error }
  }

  var s = summarizeDiagnostics(req.data)
  var rangeOptions = [
    { value: '1', label: t('diag.range.1') },
    { value: '7', label: t('diag.range.7') },
    { value: '30', label: t('diag.range.30') },
    { value: '180', label: t('diag.range.180') },
    { value: 'all', label: t('diag.range.all') },
  ]

  return h('div', { className: 'ph-diag-detail' },
    // Top toolbar: range filter + refresh
    h('div', { className: 'ph-diag-toolbar' },
      h(UI.Segmented, { value: range, onChange: setRange, options: rangeOptions, label: t('diag.range.label') }),
      h(UI.Button, {
        icon: ICONS.refresh(13),
        disabled: req.loading,
        onClick: function () { void req.reload() },
      }, req.loading ? t('diag.refreshing') : t('diag.refresh')),
    ),

    // Projection unavailable notice
    req.data && !s.projectionAvailable
      ? h('div', { className: 'ph-diag-box' }, t('diag.projectionUnavailable'))
      : null,
    req.error
      ? h('div', { className: 'ph-diag-box is-err', role: 'alert' }, errorMessageOf(req.error))
      : null,

    // Summary KPI strip
    h('div', { className: 'ph-diag-kpis' },
      h('div', { className: 'ph-diag-kpi' },
        h('div', { className: 'ph-diag-kpi-top' }, h('span', null, t('diag.metric.errorSessions')), DIAG_ICONS.bug(14)),
        h('div', { className: 'ph-diag-kpi-val' }, String(s.errorSessionCount)),
      ),
      h('div', { className: 'ph-diag-kpi' },
        h('div', { className: 'ph-diag-kpi-top' }, h('span', null, t('diag.metric.toolErrors')), ICONS.terminal(14)),
        h('div', { className: 'ph-diag-kpi-val' }, String(s.toolErrorCount)),
      ),
      h('div', { className: 'ph-diag-kpi' },
        h('div', { className: 'ph-diag-kpi-top' }, h('span', null, t('diag.metric.retries')), ICONS.refresh(14)),
        h('div', { className: 'ph-diag-kpi-val' }, String(s.retryCount)),
      ),
      h('div', { className: 'ph-diag-kpi' },
        h('div', { className: 'ph-diag-kpi-top' }, h('span', null, t('diag.metric.modelFailures')), DIAG_ICONS.alertTriangle(14)),
        h('div', { className: 'ph-diag-kpi-val' }, String(s.failureCount)),
      ),
      h('div', { className: 'ph-diag-kpi' },
        h('div', { className: 'ph-diag-kpi-top' }, h('span', null, t('diag.metric.findings')), DIAG_ICONS.activity(14)),
        h('div', { className: 'ph-diag-kpi-val' }, String(s.findingCount)),
      ),
    ),

    // Session diagnosis, details & repair workbench
    h('section', { className: 'ph-diag-section' },
      h('div', { className: 'ph-diag-sec-head' },
        h('span', { className: 'ph-diag-sec-title' }, DIAG_ICONS.wrench(15), t('diag.tool.title')),
      ),
      h('div', { className: 'ph-diag-form' },
        h('input', {
          type: 'text',
          className: 'ph-diag-input',
          value: target,
          placeholder: t('diag.tool.placeholder'),
          onChange: function (event) { setTarget(event.target.value) },
          onKeyDown: function (event) { if (event.key === 'Enter') runDiagnosis() },
        }),
        h(UI.Button, {
          tone: 'primary',
          icon: DIAG_ICONS.stethoscope(13),
          disabled: diagnosis.phase === 'running',
          onClick: function () { runDiagnosis() },
        }, diagnosis.phase === 'running' ? t('diag.tool.running') : t('diag.tool.diagnose')),
        h(UI.Button, {
          icon: DIAG_ICONS.docSearch(13),
          disabled: details.phase === 'running',
          onClick: function () { runDetails() },
        }, details.phase === 'running' ? t('diag.tool.loading') : t('diag.tool.details')),
      ),
      h('div', { className: 'ph-diag-hint' }, t('diag.tool.hint')),

      diagnosis.phase === 'error'
        ? h('div', { className: 'ph-diag-box is-err', role: 'alert' }, diagnosis.error)
        : null,
      diagnosis.phase === 'ready' && diagnosis.value
        ? h('div', { className: 'ph-diag-box' },
          h('div', { className: 'ph-diag-row-top' },
            h('strong', null, t('diag.tool.code') + ': ' + String(diagnosis.value.code || '-')),
            diagnosis.value.repairable ? h(UI.Chip, { tone: 'warn' }, t('diag.tool.repairable')) : null,
            diagnosis.value.repaired ? h(UI.Chip, { tone: 'info' }, t('diag.tool.repaired')) : null,
          ),
          diagnosis.value.reason ? h('div', null, t('diag.tool.reason') + ': ' + diagnosis.value.reason) : null,
          diagnosis.value.advice ? h('div', { className: 'ph-diag-sub' }, t('diag.tool.advice') + ': ' + diagnosis.value.advice) : null,
          diagnosis.value.count ? h('div', null, t('diag.tool.count', { count: diagnosis.value.count })) : null,
          diagnosis.value.token
            ? h('div', { style: { marginTop: 4 } },
              h(UI.Button, {
                tone: 'primary',
                icon: DIAG_ICONS.wrench(13),
                disabled: repair.phase === 'running',
                onClick: runRepair,
              }, repair.phase === 'running' ? t('diag.tool.repairing') : t('diag.tool.repair')),
            )
            : null,
          repair.phase === 'error'
            ? h('div', { className: 'ph-diag-box is-err', role: 'alert' }, repair.error)
            : null,
          repair.phase === 'ready' && repair.value
            ? h('div', { className: 'ph-diag-box ' + (repair.value.repaired ? 'is-ok' : '') },
              t('diag.tool.repairResult', { code: String(repair.value.code || '-') }) + (repair.value.reason ? ': ' + repair.value.reason : ''),
            )
            : null,
        )
        : null,

      details.phase === 'error'
        ? h('div', { className: 'ph-diag-box is-err', role: 'alert' }, details.error)
        : null,
      details.phase === 'ready' && details.value && Array.isArray(details.value.items)
        ? h('div', { className: 'ph-diag-box' },
          details.value.items.map(function (item) {
            return h('div', { key: item.sessionId },
              h('div', { className: 'ph-diag-mono' }, item.sessionId),
              h('div', { className: 'ph-diag-sub' },
                t('diag.tool.turns', { count: item.turnCount === null || item.turnCount === undefined ? '-' : item.turnCount })
                + ' · '
                + (item.path ? t('diag.tool.artifact', { path: item.path }) : t('diag.tool.noArtifact')),
              ),
              item.error ? h('div', { className: 'ph-diag-box is-err', style: { marginTop: 4 } }, item.error) : null,
            )
          }),
        )
        : null,
    ),

    // Two-column diagnostic lists
    h('div', { className: 'ph-diag-grid2' },
      // Error sessions
      h('section', { className: 'ph-diag-section' },
        h('div', { className: 'ph-diag-sec-head' },
          h('span', { className: 'ph-diag-sec-title' }, DIAG_ICONS.bug(15), t('diag.sec.errorSessions')),
          h(UI.Chip, { tone: s.errorSessionCount > 0 ? 'error' : 'info' }, String(s.errorSessionCount)),
        ),
        s.errorSessions.length === 0
          ? h('div', { className: 'ph-diag-empty' }, t('diag.empty.errorSessions'))
          : h('div', { className: 'ph-diag-list' },
            s.errorSessions.map(function (row) {
              return h('div', { key: row.sessionId, className: 'ph-diag-row' },
                h('div', { className: 'ph-diag-mono' }, row.sessionId),
                h('div', { className: 'ph-diag-row-top' },
                  h('span', { className: 'ph-diag-sub' }, row.model || t('diag.unknownModel')),
                  h('span', { className: 'ph-diag-row-actions' },
                    row.toolErrors > 0 ? h(UI.Chip, { tone: 'error' }, t('diag.chip.errors', { count: row.toolErrors })) : null,
                    row.retries > 0 ? h(UI.Chip, { tone: 'warn' }, t('diag.chip.retries', { count: row.retries })) : null,
                    h(UI.Button, { onClick: function () { runDiagnosis(row.sessionId) } }, t('diag.tool.diagnose')),
                    canOpenSession ? h(UI.Button, { icon: ICONS.external(12), onClick: function () { openSession(row.sessionId) } }, t('diag.open')) : null,
                  ),
                ),
              )
            }),
          ),
      ),

      // Tool errors
      h('section', { className: 'ph-diag-section' },
        h('div', { className: 'ph-diag-sec-head' },
          h('span', { className: 'ph-diag-sec-title' }, ICONS.terminal(15), t('diag.sec.toolErrors')),
          h(UI.Chip, { tone: s.toolErrorCount > 0 ? 'warn' : 'info' }, String(s.toolErrorCount)),
        ),
        s.toolErrors.length === 0
          ? h('div', { className: 'ph-diag-empty' }, t('diag.empty.toolErrors'))
          : h('div', { className: 'ph-diag-list' },
            s.toolErrors.map(function (tool) {
              return h('div', { key: tool.name, className: 'ph-diag-row' },
                h('div', { className: 'ph-diag-row-top' },
                  h('span', { className: 'ph-diag-mono' }, tool.name),
                  h(UI.Chip, { tone: 'error' }, t('diag.chip.errors', { count: tool.errors })),
                ),
                h('div', { className: 'ph-diag-sub' }, t('diag.toolCalls', { calls: tool.calls, sessions: tool.sessions })),
              )
            }),
          ),
      ),

      // Model failure reasons
      h('section', { className: 'ph-diag-section' },
        h('div', { className: 'ph-diag-sec-head' },
          h('span', { className: 'ph-diag-sec-title' }, DIAG_ICONS.alertTriangle(15), t('diag.sec.modelFailures')),
          h(UI.Chip, { tone: s.failureCount > 0 ? 'error' : 'info' }, String(s.failureCount)),
        ),
        s.failures.length === 0
          ? h('div', { className: 'ph-diag-empty' }, t('diag.empty.modelFailures'))
          : h('div', { className: 'ph-diag-list' },
            s.failures.map(function (failure) {
              var isHalt = failure.kind !== 'retry'
              return h('div', { key: failure.id || (failure.sessionId + ':' + failure.code), className: 'ph-diag-row' },
                h('div', { className: 'ph-diag-row-top' },
                  h('strong', { className: 'ph-diag-mono' }, String(failure.code || 'UNKNOWN')),
                  h(UI.Chip, { tone: isHalt ? 'error' : 'warn' }, isHalt ? t('diag.failure.halt') : t('diag.failure.retry')),
                ),
                h('div', null, failureReasonText(failure, t)),
                failure.detail ? h('div', { className: 'ph-diag-sub' }, String(failure.detail).slice(0, 220)) : null,
                failure.sessionId
                  ? h('div', { className: 'ph-diag-row-top' },
                    h('span', { className: 'ph-diag-mono ph-diag-sub' }, failure.sessionId),
                    h(UI.Button, { onClick: function () { runDiagnosis(failure.sessionId) } }, t('diag.tool.diagnose')),
                  )
                  : null,
              )
            }),
          ),
      ),

      // Repeated failure evidence
      h('section', { className: 'ph-diag-section' },
        h('div', { className: 'ph-diag-sec-head' },
          h('span', { className: 'ph-diag-sec-title' }, DIAG_ICONS.activity(15), t('diag.sec.findings')),
          h(UI.Chip, { tone: s.findingCount > 0 ? 'warn' : 'info' }, String(s.findingCount)),
        ),
        s.findings.length === 0
          ? h('div', { className: 'ph-diag-empty' }, t('diag.empty.findings'))
          : h('div', { className: 'ph-diag-list' },
            s.findings.map(function (finding) {
              return h('div', { key: finding.sessionId + ':' + finding.id, className: 'ph-diag-row' },
                h('div', { style: { fontWeight: 600, fontSize: 12.5 } },
                  finding.kind === 'repeated-failure' && finding.turn !== undefined && finding.count
                    ? t('diag.finding.repeatTitle', { turn: finding.turn, count: finding.count })
                    : (finding.title || finding.id),
                ),
                h('div', { className: 'ph-diag-sub' },
                  finding.kind === 'repeated-failure' ? t('diag.finding.repeatDetail') : (finding.detail || ''),
                ),
                h('div', { className: 'ph-diag-row-top' },
                  h('span', { className: 'ph-diag-mono ph-diag-sub' }, finding.sessionId),
                  h(UI.Button, { onClick: function () { runDiagnosis(finding.sessionId) } }, t('diag.tool.diagnose')),
                ),
              )
            }),
          ),
      ),
    ),
  )
}

defineCard({
  id: 'diagnostics',
  shipped: true,
  order: 85,
  title: function () { return runtime.t('diag.title') },
  subtitle: function () { return runtime.t('diag.subtitle') },
  icon: 'diagnostics',
  accent: ACCENT,
  size: { w: 2, h: 1 },
  minSize: { w: 1, h: 1 },
  maxSize: { w: 6, h: 4 },
  texture: { icon: 'diagnostics', opacity: 5, size: 118, bleed: '-16%' },
  tags: ['diagnostics', 'troubleshoot', 'repair'],
  content: function (api) { return h(DiagnosticsCard, { api: api, t: runtime.t }) },
  detail: function (api) { return h(DiagnosticsDetail, { api: api, t: runtime.t }) },
  summarize: summarizeDiagnostics,
  failureReasonText: failureReasonText,
  dict: {
    zh: {
      'diag.title': '排查诊断',
      'diag.subtitle': '异常会话、工具报错与日志修复',
      'diag.status.healthy': '一切正常',
      'diag.status.attention': '发现异常',
      'diag.status.limited': '投影未挂载',
      'diag.status.loading': '检测中…',
      'diag.status.error': '读取失败',
      'diag.preview.sessions': '{count} 个会话',
      'diag.notice.issues': '异常会话 {sessions} · 工具报错 {tools} · 失败证据 {failures}',
      'diag.metric.errorSessions': '异常会话',
      'diag.metric.toolErrors': '工具报错',
      'diag.metric.retries': '重试次数',
      'diag.metric.modelFailures': '模型失败',
      'diag.metric.findings': '重复失败',
      'diag.metric.alerts': '失败/证据',
      'diag.range.label': '排查时间范围',
      'diag.range.1': '今天',
      'diag.range.7': '7天',
      'diag.range.30': '30天',
      'diag.range.180': '半年',
      'diag.range.all': '全部',
      'diag.refresh': '刷新',
      'diag.refreshing': '刷新中…',
      'diag.projectionUnavailable': '当前宿主未挂载会话投影服务；仍可查看实时模型失败记录并执行会话诊断/修复。',
      'diag.tool.title': '会话诊断与修复',
      'diag.tool.placeholder': '输入会话 ID，或点击下方异常会话快速诊断',
      'diag.tool.diagnose': '诊断',
      'diag.tool.running': '诊断中…',
      'diag.tool.details': '查看详情',
      'diag.tool.loading': '读取中…',
      'diag.tool.hint': '仅做只读校验；发现旧版来源或压缩帧格式问题时生成校验凭据，修复过程保留原始日志。',
      'diag.tool.noTarget': '请先输入或选择一个会话 ID。',
      'diag.tool.code': '诊断代码',
      'diag.tool.repairable': '可自动修复',
      'diag.tool.repaired': '已修复',
      'diag.tool.reason': '原因',
      'diag.tool.advice': '建议',
      'diag.tool.count': '可转换旧版来源：{count} 处',
      'diag.tool.repair': '确认修复',
      'diag.tool.repairing': '修复中…',
      'diag.tool.repairResult': '修复结果（{code}）',
      'diag.tool.repairSuccess': '会话日志已修复，原始日志已保留',
      'diag.tool.turns': '对话轮数：{count}',
      'diag.tool.artifact': '日志工件：{path}',
      'diag.tool.noArtifact': '未定位到日志工件',
      'diag.sec.errorSessions': '异常会话',
      'diag.sec.toolErrors': '工具报错聚合',
      'diag.sec.modelFailures': '模型失败原因',
      'diag.sec.findings': '重复失败证据',
      'diag.empty.errorSessions': '当前时间范围内没有报错或重试的会话。',
      'diag.empty.toolErrors': '当前时间范围内没有工具报错记录。',
      'diag.empty.modelFailures': '暂未观测到模型请求失败记录。',
      'diag.empty.findings': '暂未发现同一操作连续失败 3 次以上的证据。',
      'diag.unknownModel': '通用会话',
      'diag.chip.errors': '{count} 报错',
      'diag.chip.retries': '{count} 重试',
      'diag.toolCalls': '共调用 {calls} 次 · 涉及 {sessions} 个会话',
      'diag.open': '打开',
      'diag.failure.halt': '中断',
      'diag.failure.retry': '重试',
      'diag.finding.repeatTitle': '第 {turn} 轮 · 同一操作连续失败 {count} 次',
      'diag.finding.repeatDetail': '参数与错误结果指纹相同；这是重复失败证据，不是确定的空转或质量判决。',
      'diag.reason.TRANSPORT': '网络连接或传输中断',
      'diag.reason.TIMEOUT': '模型请求超时',
      'diag.reason.RATE_LIMIT': '模型服务暂时限流，请稍后重试',
      'diag.reason.SERVER': '模型服务端暂时异常',
      'diag.reason.EMPTY_RESPONSE': '模型未返回有效内容',
      'diag.reason.QUOTA': '账户额度不足或已用完',
      'diag.reason.AUTH': '模型认证失败，请检查登录状态或 API Key',
      'diag.reason.ACCOUNT': '账户或登录状态异常',
      'diag.reason.BAD_REQUEST': '请求参数不被当前模型接受',
      'diag.reason.UNKNOWN': '未知模型请求错误',
      'diag.reason.DEFAULT': '模型请求失败，请查看日志了解详情',
    },
    en: {
      'diag.title': 'Diagnostics',
      'diag.subtitle': 'Error sessions, tool failures & log repair',
      'diag.status.healthy': 'Healthy',
      'diag.status.attention': 'Attention',
      'diag.status.limited': 'No projection',
      'diag.status.loading': 'Scanning…',
      'diag.status.error': 'Load failed',
      'diag.preview.sessions': '{count} sessions',
      'diag.notice.issues': '{sessions} error sessions · {tools} tool errors · {failures} alerts',
      'diag.metric.errorSessions': 'Error sessions',
      'diag.metric.toolErrors': 'Tool errors',
      'diag.metric.retries': 'Retries',
      'diag.metric.modelFailures': 'Model failures',
      'diag.metric.findings': 'Repeated fails',
      'diag.metric.alerts': 'Alerts',
      'diag.range.label': 'Diagnostics range',
      'diag.range.1': 'Today',
      'diag.range.7': '7d',
      'diag.range.30': '30d',
      'diag.range.180': '180d',
      'diag.range.all': 'All',
      'diag.refresh': 'Refresh',
      'diag.refreshing': 'Refreshing…',
      'diag.projectionUnavailable': 'Session projection service is not mounted on this host; live model failures and session diagnose/repair remain available.',
      'diag.tool.title': 'Session diagnosis & repair',
      'diag.tool.placeholder': 'Enter a session ID, or click Diagnose on any session below',
      'diag.tool.diagnose': 'Diagnose',
      'diag.tool.running': 'Diagnosing…',
      'diag.tool.details': 'Details',
      'diag.tool.loading': 'Loading…',
      'diag.tool.hint': 'Read-only check first; generates a verified token for repairable legacy logs while preserving the original file.',
      'diag.tool.noTarget': 'Enter or select a session ID first.',
      'diag.tool.code': 'Code',
      'diag.tool.repairable': 'Repairable',
      'diag.tool.repaired': 'Repaired',
      'diag.tool.reason': 'Reason',
      'diag.tool.advice': 'Advice',
      'diag.tool.count': 'Convertible legacy sources: {count}',
      'diag.tool.repair': 'Run repair',
      'diag.tool.repairing': 'Repairing…',
      'diag.tool.repairResult': 'Repair result ({code})',
      'diag.tool.repairSuccess': 'Session log repaired; original log preserved',
      'diag.tool.turns': 'Turns: {count}',
      'diag.tool.artifact': 'Artifact: {path}',
      'diag.tool.noArtifact': 'Artifact unavailable',
      'diag.sec.errorSessions': 'Error sessions',
      'diag.sec.toolErrors': 'Tool error aggregation',
      'diag.sec.modelFailures': 'Model failure reasons',
      'diag.sec.findings': 'Repeated failure evidence',
      'diag.empty.errorSessions': 'No sessions with errors or retries in this range.',
      'diag.empty.toolErrors': 'No tool errors recorded in this range.',
      'diag.empty.modelFailures': 'No model request failures observed.',
      'diag.empty.findings': 'No repeated failure chains (3+ identical failures) detected.',
      'diag.unknownModel': 'General session',
      'diag.chip.errors': '{count} errors',
      'diag.chip.retries': '{count} retries',
      'diag.toolCalls': '{calls} calls across {sessions} sessions',
      'diag.open': 'Open',
      'diag.failure.halt': 'Halted',
      'diag.failure.retry': 'Retry',
      'diag.finding.repeatTitle': 'Turn {turn} · identical call failed {count} times',
      'diag.finding.repeatDetail': 'Identical argument and error fingerprints; repeated-failure evidence, not a definitive quality verdict.',
      'diag.reason.TRANSPORT': 'Network connection or transport interrupted',
      'diag.reason.TIMEOUT': 'Model request timed out',
      'diag.reason.RATE_LIMIT': 'Model service rate-limited; retry shortly',
      'diag.reason.SERVER': 'Temporary model server error',
      'diag.reason.EMPTY_RESPONSE': 'Model returned no usable content',
      'diag.reason.QUOTA': 'Insufficient account balance or quota exhausted',
      'diag.reason.AUTH': 'Authentication failed; check login or API key',
      'diag.reason.ACCOUNT': 'Account or sign-in state error',
      'diag.reason.BAD_REQUEST': 'Request parameters rejected by model',
      'diag.reason.UNKNOWN': 'Unknown model request error',
      'diag.reason.DEFAULT': 'Model request failed; check logs for details',
    },
  },
})
