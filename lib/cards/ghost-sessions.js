/**
 * Ghost & empty session cleaner card for `dsh-omihompage`.
 *
 * Displays separate statistics for root conversations (empty root sessions)
 * and subagent sessions (unreferenced orphan "ghost" children), with safe
 * two-step deletion scoped to root, subagent, or both.
 */

var h = kit.h
var React = kit.React
var ICONS = kit.ICONS
var runtime = kit.runtime
var defineCard = kit.defineCard
var useRemote = kit.useRemote
var useAnnounce = kit.useAnnounce
var remoteCall = kit.remoteCall
var publishReloader = kit.publishReloader
var pushToast = kit.pushToast

var ACCENT = '#a855f7'
var STYLE_ID = 'dsh-omihompage-ghost-sessions-css'

var GHOST_CSS = [
  '.ph-ghs-preview{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:end;height:100%;padding:2px 2px 4px}',
  '.ph-ghs-col{display:flex;flex-direction:column;gap:2px;min-width:0;padding:6px 8px;border-radius:10px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.07))}',
  '.ph-ghs-col-label{font-size:calc(10.5px * var(--ph-type-scale,1));color:var(--dsw-alias-label-secondary,#9aa4b2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ph-ghs-col-val{font-size:calc(18px * var(--ph-type-scale,1));font-weight:700;font-variant-numeric:tabular-nums;line-height:1.2}',
  '.ph-ghs-col-sub{font-size:calc(10px * var(--ph-type-scale,1));color:var(--dsw-alias-label-secondary,#9aa4b2);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ph-ghs-detail{display:flex;flex-direction:column;gap:14px}',
  '.ph-ghs-split{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}',
  '.ph-ghs-box{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:14px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
  '.ph-ghs-box-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
  '.ph-ghs-box-title{font-size:13px;font-weight:650}',
  '.ph-ghs-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
  '.ph-ghs-confirm{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px;border-radius:12px;' +
    'background:color-mix(in srgb,#e5484d 12%,var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04)));' +
    'border:1px solid color-mix(in srgb,#e5484d 40%,transparent)}',
  '.ph-ghs-list{display:flex;flex-direction:column;gap:5px;max-height:200px;overflow-y:auto;scrollbar-width:thin}',
  '.ph-ghs-row{display:flex;align-items:center;gap:8px;padding:6px 9px;border-radius:8px;font-size:11.5px;' +
    'background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.03));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.06))}',
  '.ph-ghs-id{font-family:var(--dsw-font-family-mono,ui-monospace,monospace);font-size:11px;min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ph-ghs-reasons{display:flex;flex-wrap:wrap;gap:6px}',
].join('\n')

function ensureGhostStyles() {
  if (typeof document === 'undefined' || !document.head) return
  if (document.getElementById(STYLE_ID)) return
  var el = document.createElement('style')
  el.id = STYLE_ID
  el.textContent = GHOST_CSS
  document.head.appendChild(el)
}

function summarizeReasons(skipped, scope) {
  var counts = {}
  for (var i = 0; i < skipped.length; i++) {
    var row = skipped[i]
    if (!row || (scope && row.scope !== scope)) continue
    var r = String(row.reason || 'protected')
    counts[r] = (counts[r] || 0) + 1
  }
  return Object.keys(counts).sort().map(function (k) { return { reason: k, count: counts[k] } })
}

function GhostSessionsContent(props) {
  ensureGhostStyles()
  var api = props && props.api
  var paused = Boolean(api && api.paused)
  var remote = useRemote('homepage/ghostSessionsPreview', { options: {} }, { interval: 0, paused: paused })
  var t = runtime.t

  React.useEffect(function () {
    return publishReloader('ghost-sessions', function (force) {
      if (force) {
        remoteCall('homepage/ghostSessionsPreview', { options: { force: true } }).then(function () { remote.reload() }, function () { remote.reload() })
      } else {
        remote.reload()
      }
    })
  }, [remote.reload])

  var data = remote.data || null
  var rootStat = (data && data.root) ? data.root : { total: 0, candidates: 0, protected: 0, items: [] }
  var subStat = (data && data.subagent) ? data.subagent : { total: 0, candidates: 0, protected: 0, items: [] }
  var totalCandidates = (rootStat.candidates || 0) + (subStat.candidates || 0)

  useAnnounce('ghost-sessions', React.useMemo(function () {
    if (totalCandidates <= 0) return []
    return [{
      id: 'ghost-candidates-' + rootStat.candidates + '-' + subStat.candidates,
      level: 'warn',
      text: t('card.ghost.announce')
        .replace('{root}', String(rootStat.candidates))
        .replace('{subagent}', String(subStat.candidates)),
    }]
  }, [totalCandidates, rootStat.candidates, subStat.candidates]))

  if (!data && remote.loading) {
    return h('div', { className: 'ph-hero ph-hero--wait' },
      h('span', { className: 'ph-stat-hint' }, t('card.ghost.scanning')),
    )
  }

  return h('div', { className: 'ph-ghs-preview' },
    h('div', { className: 'ph-ghs-col' },
      h('span', { className: 'ph-ghs-col-label' }, t('card.ghost.rootShort')),
      h('span', { className: 'ph-ghs-col-val' }, String(rootStat.candidates || 0)),
      h('span', { className: 'ph-ghs-col-sub' }, t('card.ghost.ofTotal').replace('{total}', String(rootStat.total || 0))),
    ),
    h('div', { className: 'ph-ghs-col' },
      h('span', { className: 'ph-ghs-col-label' }, t('card.ghost.subagentShort')),
      h('span', { className: 'ph-ghs-col-val' }, String(subStat.candidates || 0)),
      h('span', { className: 'ph-ghs-col-sub' }, t('card.ghost.ofTotal').replace('{total}', String(subStat.total || 0))),
    ),
  )
}

function GhostSessionsDetail(props) {
  ensureGhostStyles()
  var api = props && props.api
  var paused = Boolean(api && api.paused)
  var remote = useRemote('homepage/ghostSessionsPreview', { options: {} }, { interval: 0, paused: paused })
  var t = runtime.t

  var busyState = React.useState(false)
  var busy = busyState[0]
  var setBusy = busyState[1]
  var confirmState = React.useState(null)
  var confirmScope = confirmState[0]
  var setConfirmScope = confirmState[1]
  var lastResultState = React.useState(null)
  var lastResult = lastResultState[0]
  var setLastResult = lastResultState[1]
  var freshState = React.useState(null)
  var freshData = freshState[0]
  var setFreshData = freshState[1]

  React.useEffect(function () {
    return publishReloader('ghost-sessions', function () {
      setFreshData(null)
      remote.reload()
    })
  }, [remote.reload])

  var data = freshData || remote.data || null
  var rootStat = (data && data.root) ? data.root : { total: 0, candidates: 0, protected: 0, items: [] }
  var subStat = (data && data.subagent) ? data.subagent : { total: 0, candidates: 0, protected: 0, items: [] }
  var skipped = (data && Array.isArray(data.skipped)) ? data.skipped : []
  var totalCandidates = (rootStat.candidates || 0) + (subStat.candidates || 0)

  function rescan() {
    if (busy) return
    setBusy(true)
    setConfirmScope(null)
    remoteCall('homepage/ghostSessionsPreview', { options: { force: true } }).then(function (val) {
      setFreshData(val)
      remote.reload()
    }, function (err) {
      pushToast(t('card.ghost.scanFailed') + String(err && err.message ? err.message : err), 'error')
    }).finally(function () {
      setBusy(false)
    })
  }

  function runDelete(scope) {
    if (busy) return
    setBusy(true)
    setConfirmScope(null)
    remoteCall('homepage/ghostSessionsDelete', { options: { scope: scope } }).then(function (res) {
      setLastResult(res)
      if (res && res.preview) setFreshData(res.preview)
      var msg = t('card.ghost.deleteSummary')
        .replace('{root}', String((res && res.deletedRootCount) || 0))
        .replace('{subagent}', String((res && res.deletedSubagentCount) || 0))
        .replace('{failed}', String((res && Array.isArray(res.failures) ? res.failures.length : 0)))
      pushToast(msg, (res && Array.isArray(res.failures) && res.failures.length > 0) ? 'warn' : 'ok')
      remote.reload()
    }, function (err) {
      pushToast(t('card.ghost.deleteFailed') + String(err && err.message ? err.message : err), 'error')
    }).finally(function () {
      setBusy(false)
    })
  }

  var confirmCount = confirmScope === 'root'
    ? rootStat.candidates
    : confirmScope === 'subagent'
      ? subStat.candidates
      : totalCandidates

  var rootReasons = summarizeReasons(skipped, 'root')
  var subReasons = summarizeReasons(skipped, 'subagent')

  return h('div', { className: 'ph-detail-block ph-ghs-detail' },
    h('p', { className: 'ph-note' }, t('card.ghost.description')),

    h('div', { className: 'ph-ghs-split' },
      h('div', { className: 'ph-ghs-box' },
        h('div', { className: 'ph-ghs-box-head' },
          h('span', { className: 'ph-ghs-box-title' }, t('card.ghost.rootTitle')),
          h('span', { className: 'ph-chip ' + (rootStat.candidates > 0 ? 'ph-chip--warn' : 'ph-chip--ok') },
            rootStat.candidates > 0
              ? t('card.ghost.cleanableCount').replace('{n}', String(rootStat.candidates))
              : t('card.ghost.clean'),
          ),
        ),
        h('div', { className: 'ph-ghs-metrics' },
          h('div', { className: 'ph-stat' },
            h('span', { className: 'ph-stat-label' }, t('card.ghost.statTotal')),
            h('span', { className: 'ph-stat-value' }, String(rootStat.total || 0)),
          ),
          h('div', { className: 'ph-stat' },
            h('span', { className: 'ph-stat-label' }, t('card.ghost.statEmpty')),
            h('span', { className: 'ph-stat-value' }, String(rootStat.candidates || 0)),
          ),
          h('div', { className: 'ph-stat' },
            h('span', { className: 'ph-stat-label' }, t('card.ghost.statProtected')),
            h('span', { className: 'ph-stat-value' }, String(rootStat.protected || 0)),
          ),
        ),
        rootReasons.length > 0
          ? h('div', { className: 'ph-ghs-reasons' },
            rootReasons.map(function (r) {
              return h('span', { key: 'rr-' + r.reason, className: 'ph-chip' }, r.reason + ': ' + r.count)
            }),
          )
          : null,
      ),

      h('div', { className: 'ph-ghs-box' },
        h('div', { className: 'ph-ghs-box-head' },
          h('span', { className: 'ph-ghs-box-title' }, t('card.ghost.subagentTitle')),
          h('span', { className: 'ph-chip ' + (subStat.candidates > 0 ? 'ph-chip--warn' : 'ph-chip--ok') },
            subStat.candidates > 0
              ? t('card.ghost.cleanableCount').replace('{n}', String(subStat.candidates))
              : t('card.ghost.clean'),
          ),
        ),
        h('div', { className: 'ph-ghs-metrics' },
          h('div', { className: 'ph-stat' },
            h('span', { className: 'ph-stat-label' }, t('card.ghost.statTotal')),
            h('span', { className: 'ph-stat-value' }, String(subStat.total || 0)),
          ),
          h('div', { className: 'ph-stat' },
            h('span', { className: 'ph-stat-label' }, t('card.ghost.statGhost')),
            h('span', { className: 'ph-stat-value' }, String(subStat.candidates || 0)),
          ),
          h('div', { className: 'ph-stat' },
            h('span', { className: 'ph-stat-label' }, t('card.ghost.statProtected')),
            h('span', { className: 'ph-stat-value' }, String(subStat.protected || 0)),
          ),
        ),
        subReasons.length > 0
          ? h('div', { className: 'ph-ghs-reasons' },
            subReasons.map(function (r) {
              return h('span', { key: 'sr-' + r.reason, className: 'ph-chip' }, r.reason + ': ' + r.count)
            }),
          )
          : null,
      ),
    ),

    h('div', { className: 'ph-actions' },
      h('button', { type: 'button', className: 'ph-btn', disabled: busy, onClick: rescan },
        ICONS.refresh(13), busy ? t('card.ghost.working') : t('card.ghost.rescan'),
      ),
      h('button', {
        type: 'button',
        className: 'ph-btn',
        disabled: busy || rootStat.candidates === 0,
        onClick: function () { setConfirmScope('root') },
      }, t('card.ghost.cleanRootBtn').replace('{n}', String(rootStat.candidates || 0))),
      h('button', {
        type: 'button',
        className: 'ph-btn',
        disabled: busy || subStat.candidates === 0,
        onClick: function () { setConfirmScope('subagent') },
      }, t('card.ghost.cleanSubagentBtn').replace('{n}', String(subStat.candidates || 0))),
      h('button', {
        type: 'button',
        className: 'ph-btn ph-btn--primary',
        disabled: busy || totalCandidates === 0,
        onClick: function () { setConfirmScope('all') },
      }, ICONS.trash(13), t('card.ghost.cleanAllBtn').replace('{n}', String(totalCandidates))),
    ),

    confirmScope
      ? h('div', { className: 'ph-ghs-confirm', role: 'alertdialog' },
        h('span', null, t('card.ghost.confirmText').replace('{n}', String(confirmCount))),
        h('div', { className: 'ph-actions' },
          h('button', {
            type: 'button',
            className: 'ph-btn ph-btn--primary',
            disabled: busy,
            onClick: function () { runDelete(confirmScope) },
          }, t('card.ghost.confirmDelete')),
          h('button', {
            type: 'button',
            className: 'ph-btn',
            disabled: busy,
            onClick: function () { setConfirmScope(null) },
          }, t('card.ghost.cancel')),
        ),
      )
      : null,

    lastResult
      ? h('p', { className: 'ph-note' },
        t('card.ghost.deleteSummary')
          .replace('{root}', String(lastResult.deletedRootCount || 0))
          .replace('{subagent}', String(lastResult.deletedSubagentCount || 0))
          .replace('{failed}', String(Array.isArray(lastResult.failures) ? lastResult.failures.length : 0)),
      )
      : null,

    h('div', { className: 'ph-section' },
      h('div', { className: 'ph-section-title' },
        t('card.ghost.rootListTitle').replace('{n}', String(rootStat.items.length)),
      ),
      rootStat.items.length === 0
        ? h('p', { className: 'ph-note' }, t('card.ghost.noneRoot'))
        : h('div', { className: 'ph-ghs-list' },
          rootStat.items.slice(0, 40).map(function (item) {
            return h('div', { key: 'r-' + item.sessionId, className: 'ph-ghs-row' },
              h('span', { className: 'ph-chip ph-chip--warn' }, t('card.ghost.badgeRoot')),
              h('span', { className: 'ph-ghs-id', title: item.sessionId }, item.sessionId),
              item.archived ? h('span', { className: 'ph-chip' }, t('card.ghost.badgeArchived')) : null,
            )
          }),
        ),
    ),

    h('div', { className: 'ph-section' },
      h('div', { className: 'ph-section-title' },
        t('card.ghost.subagentListTitle').replace('{n}', String(subStat.items.length)),
      ),
      subStat.items.length === 0
        ? h('p', { className: 'ph-note' }, t('card.ghost.noneSubagent'))
        : h('div', { className: 'ph-ghs-list' },
          subStat.items.slice(0, 40).map(function (item) {
            return h('div', { key: 's-' + item.sessionId, className: 'ph-ghs-row' },
              h('span', { className: 'ph-chip ph-chip--error' }, t('card.ghost.badgeSubagent')),
              h('span', { className: 'ph-ghs-id', title: item.sessionId }, item.sessionId),
            )
          }),
        ),
    ),
  )
}

defineCard({
  id: 'ghost-sessions',
  shipped: true,
  order: 87,
  title: function () { return runtime.t('card.ghost.title') },
  subtitle: function () { return runtime.t('card.ghost.subtitle') },
  icon: 'ghost',
  accent: ACCENT,
  size: { w: 2, h: 1 },
  minSize: { w: 1, h: 1 },
  maxSize: { w: 4, h: 3 },
  texture: { icon: 'ghost', opacity: 5, size: 118, bleed: '-16%' },
  tags: ['ghost', 'cleanup', 'sessions', 'subagent'],
  content: function (api) { return h(GhostSessionsContent, { api: api }) },
  detail: function (api) { return h(GhostSessionsDetail, { api: api }) },
  dict: {
    zh: {
      'card.ghost.title': '幽灵对话清理',
      'card.ghost.subtitle': '根空会话与孤儿子代理分开统计',
      'card.ghost.scanning': '正在扫描空会话与幽灵子代理…',
      'card.ghost.rootShort': '根对话（空）',
      'card.ghost.subagentShort': '子代理（幽灵）',
      'card.ghost.ofTotal': '共 {total} 条',
      'card.ghost.announce': '发现可清理：根空对话 {root} 条、幽灵子代理 {subagent} 条',
      'card.ghost.description': '保守扫描所有会话：仅将「无任何消息内容、仅含初始化事件」的根对话，以及「已无任何父会话引用、且未运行」的子代理列为可清理项；运行中、含内容、fork 分支或仍被引用的会话均受保护。',
      'card.ghost.rootTitle': '根对话统计',
      'card.ghost.subagentTitle': '子代理统计',
      'card.ghost.cleanableCount': '可清理 {n} 条',
      'card.ghost.clean': '无残留',
      'card.ghost.statTotal': '总数',
      'card.ghost.statEmpty': '空对话',
      'card.ghost.statGhost': '幽灵数',
      'card.ghost.statProtected': '受保护',
      'card.ghost.rescan': '重新扫描',
      'card.ghost.working': '处理中…',
      'card.ghost.cleanRootBtn': '清理根空对话 ({n})',
      'card.ghost.cleanSubagentBtn': '清理幽灵子代理 ({n})',
      'card.ghost.cleanAllBtn': '全部清理 ({n})',
      'card.ghost.confirmText': '确认永久删除选中的 {n} 条对话？删除后不可恢复。',
      'card.ghost.confirmDelete': '确认删除',
      'card.ghost.cancel': '取消',
      'card.ghost.scanFailed': '扫描失败：',
      'card.ghost.deleteFailed': '清理失败：',
      'card.ghost.deleteSummary': '清理完成：删除根空对话 {root} 条、幽灵子代理 {subagent} 条（失败 {failed} 条）',
      'card.ghost.rootListTitle': '待清理根空对话 ({n})',
      'card.ghost.subagentListTitle': '待清理幽灵子代理 ({n})',
      'card.ghost.noneRoot': '当前没有可清理的空根对话。',
      'card.ghost.noneSubagent': '当前没有孤儿/幽灵子代理对话。',
      'card.ghost.badgeRoot': '根空会话',
      'card.ghost.badgeSubagent': '幽灵子代理',
      'card.ghost.badgeArchived': '已归档',
    },
    en: {
      'card.ghost.title': 'Ghost Session Cleanup',
      'card.ghost.subtitle': 'Split stats for empty roots & orphan subagents',
      'card.ghost.scanning': 'Scanning empty & ghost sessions…',
      'card.ghost.rootShort': 'Root (empty)',
      'card.ghost.subagentShort': 'Subagent (ghost)',
      'card.ghost.ofTotal': 'of {total} total',
      'card.ghost.announce': 'Cleanable: {root} empty root, {subagent} ghost subagent',
      'card.ghost.description': 'Conservative scan: only initialization-only root sessions and unreferenced idle subagent children are marked cleanable. Active, running, seeded, forked, or content-bearing sessions remain protected.',
      'card.ghost.rootTitle': 'Root Sessions',
      'card.ghost.subagentTitle': 'Subagent Sessions',
      'card.ghost.cleanableCount': '{n} cleanable',
      'card.ghost.clean': 'Clean',
      'card.ghost.statTotal': 'Total',
      'card.ghost.statEmpty': 'Empty',
      'card.ghost.statGhost': 'Ghosts',
      'card.ghost.statProtected': 'Protected',
      'card.ghost.rescan': 'Rescan',
      'card.ghost.working': 'Working…',
      'card.ghost.cleanRootBtn': 'Clean Empty Roots ({n})',
      'card.ghost.cleanSubagentBtn': 'Clean Ghost Subagents ({n})',
      'card.ghost.cleanAllBtn': 'Clean All ({n})',
      'card.ghost.confirmText': 'Permanently delete {n} selected session(s)? This cannot be undone.',
      'card.ghost.confirmDelete': 'Confirm Delete',
      'card.ghost.cancel': 'Cancel',
      'card.ghost.scanFailed': 'Scan failed: ',
      'card.ghost.deleteFailed': 'Cleanup failed: ',
      'card.ghost.deleteSummary': 'Cleaned {root} empty root(s) and {subagent} ghost subagent(s) ({failed} failed)',
      'card.ghost.rootListTitle': 'Cleanable Empty Root Sessions ({n})',
      'card.ghost.subagentListTitle': 'Cleanable Ghost Subagent Sessions ({n})',
      'card.ghost.noneRoot': 'No cleanable empty root sessions found.',
      'card.ghost.noneSubagent': 'No orphan/ghost subagent sessions found.',
      'card.ghost.badgeRoot': 'Empty Root',
      'card.ghost.badgeSubagent': 'Ghost Subagent',
      'card.ghost.badgeArchived': 'Archived',
    },
  },
})
