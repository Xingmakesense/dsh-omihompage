/**
 * Desktop Maintenance card for `dsh-omihompage`.
 *
 * Manages the host-integrated DSH Desktop lifecycle helpers (merged from
 * `dsh-cleanup-on-exit.ps1` and the DSH-only half of `watch-and-maximize.ps1`):
 *   - Exit-time loopback `dsh-auth-*` cookie pruning (prevents HTTP 431 auth errors)
 *   - Deferred startup & on-demand cleanup of old crash-*.log and Cookies-*.db backups
 *   - One-shot startup & on-demand maximization of the DSH Desktop window (Windows)
 */

var h = kit.h
var React = kit.React
var ICONS = kit.ICONS
var runtime = kit.runtime
var defineCard = kit.defineCard
var useRemote = kit.useRemote
var remoteCall = kit.remoteCall
var publishReloader = kit.publishReloader
var pushToast = kit.pushToast

var ACCENT = '#0ea5e9'
var STYLE_ID = 'dsh-omihompage-desktop-maintenance-css'

var DM_CSS = [
  '.ph-dm-preview{display:flex;flex-direction:column;justify-content:space-between;gap:6px;height:100%;min-height:0}',
  '.ph-dm-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:stretch}',
  '.ph-dm-col{display:flex;flex-direction:column;gap:2px;min-width:0;padding:6px 8px;border-radius:10px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.07))}',
  '.ph-dm-col-label{font-size:calc(10.5px * var(--ph-type-scale,1));color:var(--dsw-alias-label-secondary,#9aa4b2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ph-dm-col-val{font-size:calc(14px * var(--ph-type-scale,1));font-weight:700;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ph-dm-col-sub{font-size:calc(10px * var(--ph-type-scale,1));color:var(--dsw-alias-label-secondary,#9aa4b2);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ph-dm-foot{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:calc(10.5px * var(--ph-type-scale,1));color:var(--dsw-alias-label-secondary,#9aa4b2)}',
  '.ph-dm-detail{display:flex;flex-direction:column;gap:14px;max-width:780px;width:100%}',
  '.ph-dm-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}',
  '.ph-dm-stat{display:flex;flex-direction:column;gap:3px;padding:10px 12px;border-radius:12px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
  '.ph-dm-stat-label{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa4b2)}',
  '.ph-dm-stat-val{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}',
  '.ph-dm-stat-sub{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa4b2);font-variant-numeric:tabular-nums}',
  '.ph-dm-card{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:14px;' +
    'background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
  '.ph-dm-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:6px 0;' +
    'border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.06))}',
  '.ph-dm-row:last-child{border-bottom:0;padding-bottom:0}',
  '.ph-dm-row-text{display:flex;flex-direction:column;gap:2px;flex:1 1 220px;min-width:0}',
  '.ph-dm-row-title{font-size:13px;font-weight:600}',
  '.ph-dm-row-desc{font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-secondary,#9aa4b2)}',
  '.ph-dm-num{width:68px;padding:5px 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.15));' +
    'background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.15));color:inherit;font-size:12.5px;font-variant-numeric:tabular-nums}',
  '.ph-dm-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.ph-dm-toggle{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;' +
    'border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04));color:inherit}',
  '.ph-dm-toggle.is-on{border-color:transparent;background:' + ACCENT + ';color:#fff}',
  '.ph-dm-toggle:disabled{opacity:.5;cursor:default}',
].join('\n')

function ensureDmStyles() {
  if (typeof document === 'undefined' || !document.head) return
  if (document.getElementById(STYLE_ID)) return
  var el = document.createElement('style')
  el.id = STYLE_ID
  el.textContent = DM_CSS
  document.head.appendChild(el)
}

function formatBytes(value) {
  var n = Number(value)
  if (!isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return Math.round(n) + ' B'
  var units = ['B', 'KB', 'MB', 'GB']
  var i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i += 1
  }
  var s = n.toFixed(n >= 100 ? 0 : 1)
  if (s.slice(-2) === '.0') s = s.slice(0, -2)
  return s + ' ' + units[i]
}

function maximizeStatusLabel(t, lastMax, supported) {
  if (!supported) return t('card.dm.maxUnsupported')
  var status = lastMax && lastMax.status ? lastMax.status : 'idle'
  if (status === 'maximized') return t('card.dm.maxDone')
  if (status === 'already') return t('card.dm.maxAlready')
  if (status === 'no-window') return t('card.dm.maxNoWindow')
  if (status === 'error' || status === 'unchanged') return t('card.dm.maxFailed')
  return t('card.dm.maxReady')
}

function DesktopMaintenanceContent(props) {
  ensureDmStyles()
  var api = props && props.api
  var paused = Boolean(api && api.paused)
  var remote = useRemote('homepage/desktopMaintenanceState', { options: {} }, { refreshMs: 0, paused: paused })
  var t = runtime.t

  React.useEffect(function () {
    return publishReloader('desktop-maintenance', function () {
      void remote.reload(false)
    })
  }, [remote.reload])

  var data = remote.data || null
  if (!data && remote.busy) {
    return h('div', { className: 'ph-hero ph-hero--wait' },
      h('span', { className: 'ph-stat-hint' }, t('card.dm.loading')),
    )
  }

  var cfg = (data && data.config) ? data.config : { exitCookieCleanup: true, startupCrashCleanup: true, autoMaximizeDsh: true }
  var cookies = (data && data.cookies) ? data.cookies : { exists: false, bytes: 0, exitArmed: false }
  var crashLogs = (data && data.crashLogs) ? data.crashLogs : { total: 0, reclaimable: 0 }
  var backups = (data && data.backups) ? data.backups : { total: 0, reclaimable: 0 }
  var supported = data ? data.maximizeSupported === true : true
  var reclaimCount = (crashLogs.reclaimable || 0) + (backups.reclaimable || 0)

  var cookieStateText = !cfg.exitCookieCleanup
    ? t('card.dm.off')
    : (cookies.exitArmed ? t('card.dm.armed') : t('card.dm.standby'))

  var maxStateText = !supported
    ? t('card.dm.maxUnsupported')
    : (cfg.autoMaximizeDsh ? t('card.dm.on') : t('card.dm.off'))

  return h('div', { className: 'ph-dm-preview' },
    h('div', { className: 'ph-dm-cols' },
      h('div', { className: 'ph-dm-col' },
        h('span', { className: 'ph-dm-col-label' }, t('card.dm.cookieShort')),
        h('span', { className: 'ph-dm-col-val' }, cookieStateText),
        h('span', { className: 'ph-dm-col-sub' }, cookies.exists ? formatBytes(cookies.bytes) : t('card.dm.noDb')),
      ),
      h('div', { className: 'ph-dm-col' },
        h('span', { className: 'ph-dm-col-label' }, t('card.dm.maxShort')),
        h('span', { className: 'ph-dm-col-val' }, maxStateText),
        h('span', { className: 'ph-dm-col-sub' }, maximizeStatusLabel(t, data && data.lastMaximize, supported)),
      ),
    ),
    h('div', { className: 'ph-dm-foot' },
      h('span', null, t('card.dm.footLogs')
        .replace('{crash}', String(crashLogs.total || 0))
        .replace('{backups}', String(backups.total || 0))),
      reclaimCount > 0
        ? h('span', { className: 'ph-chip ph-chip--warn' }, t('card.dm.reclaimable').replace('{n}', String(reclaimCount)))
        : null,
    ),
  )
}

function DesktopMaintenanceDetail(props) {
  ensureDmStyles()
  var api = props && props.api
  var paused = Boolean(api && api.paused)
  var remote = useRemote('homepage/desktopMaintenanceState', { options: {} }, { refreshMs: 0, paused: paused })
  var t = runtime.t

  var freshState = React.useState(null)
  var fresh = freshState[0]
  var setFresh = freshState[1]
  var busyState = React.useState(false)
  var busy = busyState[0]
  var setBusy = busyState[1]
  var keepDraftState = React.useState(null)
  var keepDraft = keepDraftState[0]
  var setKeepDraft = keepDraftState[1]

  React.useEffect(function () {
    return publishReloader('desktop-maintenance', function () {
      setFresh(null)
      void remote.reload(false)
    })
  }, [remote.reload])

  var data = fresh || remote.data || null
  var cfg = (data && data.config)
    ? data.config
    : { exitCookieCleanup: true, startupCrashCleanup: true, autoMaximizeDsh: true, crashKeep: 3, backupKeep: 5 }
  var cookies = (data && data.cookies) ? data.cookies : { exists: false, bytes: 0, exitArmed: false }
  var crashLogs = (data && data.crashLogs) ? data.crashLogs : { total: 0, reclaimable: 0, totalBytes: 0, reclaimableBytes: 0, keep: 3 }
  var backups = (data && data.backups) ? data.backups : { total: 0, reclaimable: 0, totalBytes: 0, reclaimableBytes: 0, keep: 5 }
  var supported = data ? data.maximizeSupported === true : true
  var reclaimTotal = (crashLogs.reclaimable || 0) + (backups.reclaimable || 0)

  var draftCrash = keepDraft && keepDraft.crashKeep !== undefined ? keepDraft.crashKeep : cfg.crashKeep
  var draftBackup = keepDraft && keepDraft.backupKeep !== undefined ? keepDraft.backupKeep : cfg.backupKeep

  function savePatch(patch, toastKey) {
    if (busy) return
    setBusy(true)
    remoteCall('homepage/desktopMaintenanceSave', { options: patch }).then(function (next) {
      setFresh(next)
      setKeepDraft(null)
      pushToast(t(toastKey || 'card.dm.saved'), 'info')
      void remote.reload(true)
    }, function (err) {
      pushToast(t('card.dm.saveFailed') + String(err && err.message ? err.message : err), 'error')
    }).finally(function () {
      setBusy(false)
    })
  }

  function runAction(action) {
    if (busy) return
    setBusy(true)
    remoteCall('homepage/desktopMaintenanceRun', { options: { action: action } }).then(function (res) {
      if (res && res.state) setFresh(res.state)
      if (action === 'clean') {
        var r = (res && res.result) || {}
        pushToast(
          t('card.dm.cleanDone')
            .replace('{crash}', String(r.crashRemoved || 0))
            .replace('{backups}', String(r.backupsRemoved || 0))
            .replace('{size}', formatBytes((r.crashBytes || 0) + (r.backupsBytes || 0))),
          'info',
        )
      } else if (action === 'maximize') {
        var m = (res && res.result) || {}
        pushToast(maximizeStatusLabel(t, m, supported), m.ok ? 'info' : 'warn')
      }
      void remote.reload(true)
    }, function (err) {
      pushToast(t('card.dm.actionFailed') + String(err && err.message ? err.message : err), 'error')
    }).finally(function () {
      setBusy(false)
    })
  }

  return h('div', { className: 'ph-detail-block ph-dm-detail' },
    h('p', { className: 'ph-note' }, t('card.dm.description')),
    h('div', { className: 'ph-dm-stats' },
      h('div', { className: 'ph-dm-stat' },
        h('span', { className: 'ph-dm-stat-label' }, t('card.dm.statCookie')),
        h('span', { className: 'ph-dm-stat-val' }, cookies.exists ? formatBytes(cookies.bytes) : '—'),
        h('span', { className: 'ph-dm-stat-sub' }, cookies.exitArmed ? t('card.dm.armed') : (cfg.exitCookieCleanup ? t('card.dm.standby') : t('card.dm.off'))),
      ),
      h('div', { className: 'ph-dm-stat' },
        h('span', { className: 'ph-dm-stat-label' }, t('card.dm.statCrash')),
        h('span', { className: 'ph-dm-stat-val' }, String(crashLogs.total || 0)),
        h('span', { className: 'ph-dm-stat-sub' }, t('card.dm.statReclaim').replace('{n}', String(crashLogs.reclaimable || 0))),
      ),
      h('div', { className: 'ph-dm-stat' },
        h('span', { className: 'ph-dm-stat-label' }, t('card.dm.statBackups')),
        h('span', { className: 'ph-dm-stat-val' }, String(backups.total || 0)),
        h('span', { className: 'ph-dm-stat-sub' }, t('card.dm.statReclaim').replace('{n}', String(backups.reclaimable || 0))),
      ),
      h('div', { className: 'ph-dm-stat' },
        h('span', { className: 'ph-dm-stat-label' }, t('card.dm.statMaximize')),
        h('span', { className: 'ph-dm-stat-val' }, maximizeStatusLabel(t, data && data.lastMaximize, supported)),
        h('span', { className: 'ph-dm-stat-sub' }, supported ? (cfg.autoMaximizeDsh ? t('card.dm.autoOn') : t('card.dm.autoOff')) : t('card.dm.winOnly')),
      ),
    ),

    h('div', { className: 'ph-dm-card' },
      h('div', { className: 'ph-dm-row' },
        h('div', { className: 'ph-dm-row-text' },
          h('span', { className: 'ph-dm-row-title' }, t('card.dm.optExitCookie')),
          h('span', { className: 'ph-dm-row-desc' }, t('card.dm.optExitCookieDesc')),
        ),
        h('button', {
          type: 'button',
          className: 'ph-dm-toggle' + (cfg.exitCookieCleanup ? ' is-on' : ''),
          disabled: busy,
          onClick: function () { savePatch({ exitCookieCleanup: !cfg.exitCookieCleanup }) },
        }, cfg.exitCookieCleanup ? t('card.dm.on') : t('card.dm.off')),
      ),
      h('div', { className: 'ph-dm-row' },
        h('div', { className: 'ph-dm-row-text' },
          h('span', { className: 'ph-dm-row-title' }, t('card.dm.optStartupCrash')),
          h('span', { className: 'ph-dm-row-desc' }, t('card.dm.optStartupCrashDesc')),
        ),
        h('button', {
          type: 'button',
          className: 'ph-dm-toggle' + (cfg.startupCrashCleanup ? ' is-on' : ''),
          disabled: busy,
          onClick: function () { savePatch({ startupCrashCleanup: !cfg.startupCrashCleanup }) },
        }, cfg.startupCrashCleanup ? t('card.dm.on') : t('card.dm.off')),
      ),
      h('div', { className: 'ph-dm-row' },
        h('div', { className: 'ph-dm-row-text' },
          h('span', { className: 'ph-dm-row-title' }, t('card.dm.optAutoMax')),
          h('span', { className: 'ph-dm-row-desc' }, t('card.dm.optAutoMaxDesc')),
        ),
        h('button', {
          type: 'button',
          className: 'ph-dm-toggle' + (cfg.autoMaximizeDsh && supported ? ' is-on' : ''),
          disabled: busy || !supported,
          onClick: function () { savePatch({ autoMaximizeDsh: !cfg.autoMaximizeDsh }) },
        }, !supported ? t('card.dm.maxUnsupported') : (cfg.autoMaximizeDsh ? t('card.dm.on') : t('card.dm.off'))),
      ),
      h('div', { className: 'ph-dm-row' },
        h('div', { className: 'ph-dm-row-text' },
          h('span', { className: 'ph-dm-row-title' }, t('card.dm.optRetention')),
          h('span', { className: 'ph-dm-row-desc' }, t('card.dm.optRetentionDesc')),
        ),
        h('div', { className: 'ph-dm-actions' },
          h('label', { style: { fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px' } },
            t('card.dm.keepCrash'),
            h('input', {
              type: 'number',
              min: 1,
              max: 20,
              className: 'ph-dm-num',
              value: String(draftCrash),
              onChange: function (e) {
                setKeepDraft({ crashKeep: Number(e.target.value), backupKeep: draftBackup })
              },
            }),
          ),
          h('label', { style: { fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px' } },
            t('card.dm.keepBackup'),
            h('input', {
              type: 'number',
              min: 1,
              max: 20,
              className: 'ph-dm-num',
              value: String(draftBackup),
              onChange: function (e) {
                setKeepDraft({ crashKeep: draftCrash, backupKeep: Number(e.target.value) })
              },
            }),
          ),
          h('button', {
            type: 'button',
            className: 'ph-btn',
            disabled: busy || (draftCrash === cfg.crashKeep && draftBackup === cfg.backupKeep),
            onClick: function () { savePatch({ crashKeep: draftCrash, backupKeep: draftBackup }) },
          }, t('card.dm.saveKeep')),
        ),
      ),
    ),

    h('div', { className: 'ph-dm-actions' },
      h('button', {
        type: 'button',
        className: 'ph-btn ph-btn--primary',
        disabled: busy,
        onClick: function () { runAction('clean') },
      }, busy ? t('card.dm.working') : t('card.dm.cleanNow').replace('{n}', String(reclaimTotal))),
      h('button', {
        type: 'button',
        className: 'ph-btn',
        disabled: busy || !supported,
        onClick: function () { runAction('maximize') },
      }, t('card.dm.maxNow')),
      h('button', {
        type: 'button',
        className: 'ph-btn',
        disabled: busy,
        onClick: function () { setFresh(null); void remote.reload(false) },
      }, t('card.dm.refresh')),
    ),
  )
}

defineCard({
  id: 'desktop-maintenance',
  shipped: true,
  order: 88,
  title: function () { return runtime.t('card.dm.title') },
  subtitle: function () { return runtime.t('card.dm.subtitle') },
  icon: 'setting',
  accent: ACCENT,
  size: { w: 2, h: 1 },
  minSize: { w: 1, h: 1 },
  maxSize: { w: 4, h: 3 },
  texture: { icon: 'setting', opacity: 5, size: 118, bleed: '-16%' },
  tags: ['desktop', 'cookies', 'maximize', 'cleanup', 'maintenance'],
  content: function (api) { return h(DesktopMaintenanceContent, { api: api }) },
  detail: function (api) { return h(DesktopMaintenanceDetail, { api: api }) },
  dict: {
    zh: {
      'card.dm.title': '桌面维护',
      'card.dm.subtitle': '退出 Cookie 清理与 DSH 窗口最大化',
      'card.dm.loading': '正在读取桌面维护状态…',
      'card.dm.cookieShort': '退出清 Cookie',
      'card.dm.maxShort': 'DSH 窗口最大化',
      'card.dm.on': '已开启',
      'card.dm.off': '已关闭',
      'card.dm.armed': '已就绪',
      'card.dm.standby': '待机',
      'card.dm.noDb': '未检测到 Cookies',
      'card.dm.footLogs': '崩溃日志 {crash} 份 · Cookie 备份 {backups} 份',
      'card.dm.reclaimable': '可清理 {n} 份',
      'card.dm.description': '无常驻后台进程：DSH 运行期间绝不修改 Cookie 数据库，仅在完全退出后通过一次性进程清理回环 dsh-auth-* Cookie（防 HTTP 431 认证失败）；启动时可选自动最大化 DSH 窗口一次，不干扰后续手动还原或最小化。',
      'card.dm.statCookie': 'Cookie 数据库',
      'card.dm.statCrash': '崩溃日志',
      'card.dm.statBackups': 'Cookie 备份',
      'card.dm.statMaximize': 'DSH 窗口状态',
      'card.dm.statReclaim': '超出保留 {n} 份',
      'card.dm.autoOn': '启动自动最大化',
      'card.dm.autoOff': '启动不自动最大化',
      'card.dm.winOnly': '仅 Windows 支持',
      'card.dm.maxDone': '已最大化',
      'card.dm.maxAlready': '已是最大化',
      'card.dm.maxNoWindow': '未找到主窗口',
      'card.dm.maxFailed': '未能最大化',
      'card.dm.maxReady': '待触发',
      'card.dm.maxUnsupported': '仅 Windows',
      'card.dm.optExitCookie': '退出时清理 dsh-auth-* Cookie',
      'card.dm.optExitCookieDesc': '仅在 DSH Desktop 完全退出后执行，先自动备份再删除回环地址临时认证 Cookie 并压缩数据库。',
      'card.dm.optStartupCrash': '启动时清理过期崩溃日志与备份',
      'card.dm.optStartupCrashDesc': '启动后延迟异步清理超出保留份数的 crash-*.log 与 Cookies-*.db，不影响启动速度。',
      'card.dm.optAutoMax': '启动时自动最大化 DSH 窗口',
      'card.dm.optAutoMaxDesc': '仅针对 DeepSeek Harness 主窗口执行一次最大化（不影响其他软件），不与手动还原冲突。',
      'card.dm.optRetention': '保留份数',
      'card.dm.optRetentionDesc': '按修改时间保留最新的崩溃日志与 Cookie 备份，其余在自动或手动清理时移除。',
      'card.dm.keepCrash': '崩溃日志',
      'card.dm.keepBackup': 'Cookie 备份',
      'card.dm.saveKeep': '保存份数',
      'card.dm.cleanNow': '立即清理旧日志与备份 ({n})',
      'card.dm.maxNow': '立即最大化 DSH 窗口',
      'card.dm.refresh': '刷新状态',
      'card.dm.working': '处理中…',
      'card.dm.saved': '桌面维护设置已保存',
      'card.dm.saveFailed': '保存失败：',
      'card.dm.actionFailed': '执行失败：',
      'card.dm.cleanDone': '已清理 {crash} 份崩溃日志、{backups} 份备份（释放 {size}）',
    },
    en: {
      'card.dm.title': 'Desktop Maintenance',
      'card.dm.subtitle': 'Exit cookie cleanup & DSH window maximize',
      'card.dm.loading': 'Reading desktop maintenance status…',
      'card.dm.cookieShort': 'Exit cookie prune',
      'card.dm.maxShort': 'DSH window maximize',
      'card.dm.on': 'Enabled',
      'card.dm.off': 'Disabled',
      'card.dm.armed': 'Armed',
      'card.dm.standby': 'Standby',
      'card.dm.noDb': 'No Cookies DB',
      'card.dm.footLogs': '{crash} crash logs · {backups} cookie backups',
      'card.dm.reclaimable': '{n} reclaimable',
      'card.dm.description': 'Zero resident background processes: never touches the Cookies database while DSH is running; spawns a bounded one-shot worker after DSH exits to prune loopback dsh-auth-* cookies (preventing HTTP 431 errors). Optionally maximizes the DSH window once on launch without fighting manual resize.',
      'card.dm.statCookie': 'Cookies DB',
      'card.dm.statCrash': 'Crash logs',
      'card.dm.statBackups': 'Cookie backups',
      'card.dm.statMaximize': 'DSH window',
      'card.dm.statReclaim': '{n} past retention',
      'card.dm.autoOn': 'Auto-maximize on launch',
      'card.dm.autoOff': 'Auto-maximize off',
      'card.dm.winOnly': 'Windows only',
      'card.dm.maxDone': 'Maximized',
      'card.dm.maxAlready': 'Already maximized',
      'card.dm.maxNoWindow': 'No main window',
      'card.dm.maxFailed': 'Could not maximize',
      'card.dm.maxReady': 'Ready',
      'card.dm.maxUnsupported': 'Windows only',
      'card.dm.optExitCookie': 'Prune dsh-auth-* cookies on exit',
      'card.dm.optExitCookieDesc': 'Runs only after DSH Desktop fully exits; backs up Cookies, deletes loopback auth cookies, and runs VACUUM.',
      'card.dm.optStartupCrash': 'Tidy old crash logs & backups on launch',
      'card.dm.optStartupCrashDesc': 'Deferred non-blocking cleanup of crash-*.log and Cookies-*.db beyond retention count.',
      'card.dm.optAutoMax': 'Auto-maximize DSH window on launch',
      'card.dm.optAutoMaxDesc': 'Maximizes only DeepSeek Harness once on startup (never other apps or later manual restores).',
      'card.dm.optRetention': 'Retention counts',
      'card.dm.optRetentionDesc': 'Newest crash logs and cookie backups to keep; older files are removed during cleanup.',
      'card.dm.keepCrash': 'Crash logs',
      'card.dm.keepBackup': 'Backups',
      'card.dm.saveKeep': 'Save counts',
      'card.dm.cleanNow': 'Clean old logs & backups ({n})',
      'card.dm.maxNow': 'Maximize DSH window now',
      'card.dm.refresh': 'Refresh',
      'card.dm.working': 'Working…',
      'card.dm.saved': 'Desktop maintenance settings saved',
      'card.dm.saveFailed': 'Save failed: ',
      'card.dm.actionFailed': 'Action failed: ',
      'card.dm.cleanDone': 'Removed {crash} crash log(s) and {backups} backup(s) ({size} freed)',
    },
  },
})
