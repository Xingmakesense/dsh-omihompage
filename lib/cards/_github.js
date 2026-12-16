/**
 * Shared kit for the four GitHub cards: the stylesheet, a few primitives the
 * framework lacks (a multi-line field, a select, a list row, an external
 * link), the host-error localisation, and the state hook every GitHub card
 * starts from. A partial: spliced before the cards, and read as `kit.github`.
 *
 * @module dsh-omihompage/cards/_github
 */
    var ghH = kit.h
    var ghReact = kit.React
    var ghUI = kit.UI
    var ghICONS = kit.ICONS
    var ghRuntime = kit.runtime
    var ghRemoteCall = kit.remoteCall
    var ghUseRemote = kit.useRemote
    var ghUseAnnounce = kit.useAnnounce
    var ghPushToast = kit.pushToast
    var dict = kit.dict

    /** GitHub's own dark-theme accents, one per card. */
    var GH_ACCENT = { account: '#a371f7', repos: '#58a6ff', release: '#3fb950', explore: '#d29922' }

    var ghStylesReady = false
    function ghEnsureStyles() {
      if (ghStylesReady) return
      ghStylesReady = true
      ghRuntime.insertCss([
        '.ph-gh{--gh-accent:var(--dsw-alias-brand-primary,#58a6ff);display:flex;flex-direction:column;gap:14px;min-width:0}',
        '.ph-gh-sec{display:flex;flex-direction:column;gap:9px;padding:14px 16px;border-radius:14px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));background:color-mix(in srgb,var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04)) 70%,transparent)}',
        '.ph-gh-sec-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.ph-gh-sec-head h4{margin:0;font-size:12.5px;font-weight:650}.ph-gh-sec-head .ph-head-spacer{flex:1}',
        '.ph-gh-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px 12px}',
        '.ph-gh-field{display:flex;flex-direction:column;gap:4px;min-width:0;font-size:11.5px;color:var(--dsw-alias-label-secondary,#9aa4b2)}',
        '.ph-gh-field > span:first-child{font-size:11px;font-weight:600;letter-spacing:.02em}',
        '.ph-gh-input,.ph-gh-select,.ph-gh-textarea{box-sizing:border-box;width:100%;font:inherit;font-size:12.5px;color:var(--dsw-alias-label-primary,#e6e8ea);background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.25));border:0.5px solid var(--dsw-alias-border-l4,rgba(255,255,255,.14));border-radius:9px;padding:7px 10px;outline:none;min-width:0}',
        '.ph-gh-input:focus,.ph-gh-select:focus,.ph-gh-textarea:focus{border-color:color-mix(in srgb,var(--gh-accent) 70%,transparent);box-shadow:0 0 0 3px color-mix(in srgb,var(--gh-accent) 18%,transparent)}',
        '.ph-gh-input:disabled,.ph-gh-select:disabled,.ph-gh-textarea:disabled{opacity:.55}',
        '.ph-gh-textarea{resize:vertical;min-height:96px;line-height:1.55;font-family:var(--dsw-font-family-mono,ui-monospace,Consolas,monospace);font-size:11.5px}',
        '.ph-gh-select{appearance:none;padding-right:28px;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 14px) 52%,calc(100% - 9px) 52%;background-size:5px 5px;background-repeat:no-repeat;cursor:pointer}',
        '.ph-gh-mono{font-family:var(--dsw-font-family-mono,ui-monospace,Consolas,monospace);font-variant-numeric:tabular-nums}',
        '.ph-gh-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:10px;cursor:pointer;min-width:0;border:1px solid transparent}',
        '.ph-gh-row:hover{background:color-mix(in srgb,currentColor 6%,transparent);border-color:color-mix(in srgb,currentColor 10%,transparent)}',
        '.ph-gh-row.is-static{cursor:default}.ph-gh-row.is-static:hover{background:transparent;border-color:transparent}',
        '.ph-gh-row-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}.ph-gh-row-title{font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;align-items:center;gap:6px}',
        '.ph-gh-row-desc{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa4b2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.ph-gh-row-meta{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#81858c);display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
        '.ph-gh-row-icon{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;flex:none;background:color-mix(in srgb,var(--gh-accent) 14%,transparent);color:var(--gh-accent)}',
        '.ph-gh-list{display:flex;flex-direction:column;gap:2px}',
        '.ph-gh-link{color:var(--gh-accent);text-decoration:none;display:inline-flex;align-items:center;gap:4px}.ph-gh-link:hover{text-decoration:underline}',
        '.ph-gh-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
        '.ph-gh-avatar{position:relative;isolation:isolate;border-radius:50%;object-fit:cover;flex:none;background:color-mix(in srgb,var(--gh-accent) 20%,transparent)}.ph-gh-avatar.is-loaded{background:transparent}',
        '.ph-gh-code{font-family:var(--dsw-font-family-mono,ui-monospace,Consolas,monospace);font-size:22px;font-weight:700;letter-spacing:.14em;padding:10px 16px;border-radius:12px;background:color-mix(in srgb,var(--gh-accent) 14%,transparent);color:var(--dsw-alias-label-primary,#e6e8ea);border:1px solid color-mix(in srgb,var(--gh-accent) 36%,transparent);user-select:all}',
        '.ph-gh-crumb{display:flex;align-items:center;gap:4px;flex-wrap:wrap;font-size:11.5px;font-family:var(--dsw-font-family-mono,ui-monospace,Consolas,monospace)}',
        '.ph-gh-crumb button{border:0;background:transparent;color:var(--gh-accent);cursor:pointer;font:inherit;padding:2px 4px;border-radius:5px}.ph-gh-crumb button:hover{background:color-mix(in srgb,currentColor 12%,transparent)}',
        '.ph-gh-spin{width:14px;height:14px;border-radius:50%;border:1.6px solid color-mix(in srgb,currentColor 30%,transparent);border-top-color:currentColor;animation:ph-gh-spin .6s linear infinite;display:inline-block;flex:none}',
        '@keyframes ph-gh-spin{to{transform:rotate(360deg)}}',
        '.ph-gh-status{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#9aa4b2);min-height:20px}',
        '.ph-gh-status.is-error{color:var(--dsw-alias-state-error-primary,#e5484d)}.ph-gh-status.is-ok{color:var(--dsw-alias-state-success-primary,#2ea043)}',
        '.ph-gh-tabs{display:flex;gap:3px;padding:3px;border-radius:10px;background:color-mix(in srgb,currentColor 5%,transparent);width:fit-content}',
        '.ph-gh-tab{border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:11.5px;font-weight:600;padding:5px 10px;cursor:pointer}',
        '.ph-gh-tab.is-active{background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.1));box-shadow:0 1px 3px rgba(0,0,0,.2)}',
        '.ph-gh-mark{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--gh-accent);margin-right:6px;vertical-align:middle}',
        '.ph-gh-sep{border:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));margin:2px 0}',
        '.ph-gh-notice{font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary,#9aa4b2);margin:0}',
        '.ph-gh-comment{padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.06))}.ph-gh-comment:last-child{border-bottom:0}',
        '.ph-gh-comment-head{display:flex;gap:8px;align-items:baseline;font-size:11px;color:var(--dsw-alias-label-tertiary,#81858c);margin-bottom:3px}.ph-gh-comment-head strong{color:var(--dsw-alias-label-primary,#e6e8ea)}',
        '.ph-gh-md{font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;max-height:360px;overflow:auto}',
        '.ph-gh-toggle{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer;color:var(--dsw-alias-label-secondary,#9aa4b2)}.ph-gh-toggle.is-on{color:var(--dsw-alias-label-primary,#e6e8ea)}',
        '@media(prefers-reduced-motion:reduce){.ph-gh-spin{animation:none}}',
      ].join(''))
    }

    /** @returns a short "n B / KB / MB / GB" spelling. */
    function ghBytes(n) {
      var value = Number(n) || 0
      if (value >= 1024 ** 3) return (value / 1024 ** 3).toFixed(1) + ' GB'
      if (value >= 1024 ** 2) return (value / 1024 ** 2).toFixed(1) + ' MB'
      if (value >= 1024) return (value / 1024).toFixed(1) + ' KB'
      return value + ' B'
    }

    /** @returns "just now / 5 min ago / …" from an ISO instant. */
    function ghWhen(iso, t) {
      var at = Date.parse(iso)
      if (!Number.isFinite(at)) return ''
      var seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
      if (seconds < 60) return t('gh.when.now')
      if (seconds < 3600) return t('gh.when.minutes', { count: Math.round(seconds / 60) })
      if (seconds < 86400) return t('gh.when.hours', { count: Math.round(seconds / 3600) })
      if (seconds < 86400 * 30) return t('gh.when.days', { count: Math.round(seconds / 86400) })
      return new Date(at).toISOString().slice(0, 10)
    }

    /**
     * Localise a host error where it carries a code; GitHub's own messages
     * (an API refusal, a validation) are already specific and pass through.
     */
    function ghErrorText(error, t) {
      if (!error) return ''
      var text = String(error.message !== undefined ? error.message : error)
      var code = error.code || ''
      if (code === 'tls_error') return t('gh.error.tls')
      if (code === 'dns_error') return t('gh.error.dns')
      if (code === 'timeout') return t('gh.error.timeout')
      if (code === 'connection_error') return t('gh.error.connection')
      if (code === 'network' || code === 'network_error') return t('gh.error.network')
      if (code === 'bad_proxy') return t('gh.error.proxy')
      return text.replace(/^homepage:\s*/, '')
    }

    /** The shared error extractor a card hands to `ghErrorText`. */
    function ghRemoteError(remote, data) {
      return remote.error || (data && data.error && data.error.message ? data.error.message : null)
    }

    /** An external link that opens beside the app. */
    function GhLink(props) {
      return ghH('a', { className: 'ph-gh-link', href: props.href, target: '_blank', rel: 'noreferrer', title: props.title || undefined, onClick: props.onClick },
        props.icon ? ghICONS.external(12) : null, props.children)
    }

    /** A user avatar that shows the GitHub mark only while loading or on failure — never overlapping the loaded image. */
    function GhAvatar(props) {
      var size = props.size || 40
      var src = typeof props.src === 'string' ? props.src.trim() : ''
      var statusState = ghReact.useState(src ? 'loading' : 'empty')
      var status = statusState[0]
      var setStatus = statusState[1]
      var imgRef = ghReact.useRef(null)
      ghReact.useEffect(function () {
        if (!src) { setStatus('empty'); return }
        var node = imgRef.current
        if (node && node.complete && node.naturalWidth > 0) setStatus('loaded')
        else setStatus('loading')
      }, [src])
      var showImg = Boolean(src) && status !== 'error'
      var showFallback = !showImg || status !== 'loaded'
      return ghH('span', {
        className: 'ph-gh-avatar' + (status === 'loaded' ? ' is-loaded' : ''),
        style: { position: 'relative', width: size + 'px', height: size + 'px', display: 'inline-grid', placeItems: 'center', overflow: 'hidden' },
      },
        showFallback ? ghH('span', { className: 'ph-gh-avatar-fallback', style: { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', zIndex: 0, color: 'inherit', opacity: 0.55 }, 'aria-hidden': 'true' }, ghICONS.github(Math.round(size * 0.6))) : null,
        showImg ? ghH('img', {
          ref: imgRef, src: src, alt: '', width: size, height: size,
          style: { position: 'relative', zIndex: 1, width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: status === 'loaded' ? 1 : 0 },
          loading: 'lazy',
          onLoad: function () { setStatus('loaded') },
          onError: function () { setStatus('error') },
        }) : null)
    }

    /** A multi-line field; the draft is local until the caller's `onChange`. */
    function GhTextArea(props) {
      return ghH('textarea', {
        className: 'ph-gh-textarea', value: props.value || '', placeholder: props.placeholder || undefined, rows: props.rows || 4,
        disabled: props.disabled === true, spellCheck: false, 'aria-label': props.label || undefined,
        onChange: function (event) { if (props.onChange) props.onChange(event.target.value) },
      })
    }

    /** A labelled single-line field. */
    function GhField(props) {
      return ghH('label', { className: 'ph-gh-field' },
        ghH('span', null, props.label),
        props.textarea ? ghH(GhTextArea, { value: props.value, placeholder: props.placeholder, onChange: props.onChange, disabled: props.disabled, rows: props.rows, label: props.label })
          : ghH('input', { className: 'ph-gh-input' + (props.mono ? ' ph-gh-mono' : ''), type: props.type || 'text', value: props.value || '', placeholder: props.placeholder || undefined, disabled: props.disabled === true, spellCheck: false, 'aria-label': props.label,
            onChange: function (event) { if (props.onChange) props.onChange(event.target.value) },
            onKeyDown: function (event) { if (event.key === 'Enter' && props.onEnter) props.onEnter() } }),
        props.hint ? ghH('span', { className: 'ph-gh-notice' }, props.hint) : null)
    }

    /** A labelled `<select>`; `options` are `{ value, label }`. */
    function GhSelect(props) {
      return ghH('label', { className: 'ph-gh-field' },
        ghH('span', null, props.label),
        ghH('select', { className: 'ph-gh-select', value: props.value === undefined || props.value === null ? '' : props.value, disabled: props.disabled === true, 'aria-label': props.label,
          onChange: function (event) { if (props.onChange) props.onChange(event.target.value) } },
          (props.options || []).map(function (option) { return ghH('option', { key: option.value, value: option.value }, option.label) })))
    }

    /** A segmented tab strip for a detail page. */
    function GhTabs(props) {
      return ghH('div', { className: 'ph-gh-tabs', role: 'tablist' }, (props.options || []).map(function (option) {
        var active = option.value === props.value
        return ghH('button', { key: option.value, type: 'button', role: 'tab', 'aria-selected': active, className: 'ph-gh-tab' + (active ? ' is-active' : ''),
          onClick: function () { if (props.onChange) props.onChange(option.value) } }, option.label)
      }))
    }

    /** One list row: an icon, a title line, an optional description and meta. */
    function GhRow(props) {
      return ghH('div', { className: 'ph-gh-row' + (props.onClick ? '' : ' is-static'), role: props.onClick ? 'button' : undefined, tabIndex: props.onClick ? 0 : undefined,
        onClick: props.onClick, onKeyDown: function (event) { if (props.onClick && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); props.onClick() } } },
        props.icon ? ghH('span', { className: 'ph-gh-row-icon' }, props.icon) : null,
        ghH('div', { className: 'ph-gh-row-main' },
          ghH('div', { className: 'ph-gh-row-title' }, props.title),
          props.desc ? ghH('div', { className: 'ph-gh-row-desc', title: props.desc }, props.desc) : null,
          props.meta ? ghH('div', { className: 'ph-gh-row-meta' }, props.meta) : null),
        props.trailing || null)
    }

    /** A status line: a spinner while busy, the error in red, else nothing. */
    function GhStatus(props) {
      if (props.busy) return ghH('div', { className: 'ph-gh-status', role: 'status' }, ghH('span', { className: 'ph-gh-spin' }), props.busy)
      if (props.error) return ghH('div', { className: 'ph-gh-status is-error', role: 'alert' }, ghICONS.error(13), props.error)
      if (props.ok) return ghH('div', { className: 'ph-gh-status is-ok', role: 'status' }, ghICONS.check(13), props.ok)
      return null
    }

    /**
     * Run one GitHub write with the card's busy/error conventions.
     * @returns the value, or null after setting `error` with a localised message.
     */
    function ghRun(busySet, errorSet, t, label, fn) {
      busySet(label || '…')
      errorSet(null)
      return Promise.resolve().then(fn).then(function (value) { busySet(''); return value },
        function (error) { busySet(''); errorSet(ghErrorText(error, t)); return null })
    }

    /** Section wrapper with the card's heading style. */
    function GhSection(props) {
      return ghH('section', { className: 'ph-gh-sec', 'aria-label': props.title || undefined },
        props.title ? ghH('div', { className: 'ph-gh-sec-head' }, ghH('h4', null, props.title), ghH('span', { className: 'ph-head-spacer' }), props.head || null) : null,
        props.children)
    }

    /** Copy text to the clipboard with a toast fallback. */
    function ghCopy(text, t) {
      var done = function () { ghPushToast(t('gh.copied'), 'info') }
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(done, function () { ghPushToast(text, 'info') })
      } else ghPushToast(text, 'info')
    }

    /**
     * The connection every GitHub card reads. One remote whose cadence follows
     * the login: a waiting device-flow login needs a fast poll, a settled one is
     * read rarely. Switching the interval on the same hook (rather than mounting
     * a second remote) keeps a waiting login at one request per tick instead of
     * two.
     */
    function useGithubState(enabled, paused) {
      // One remote, and one only. The cadence lives in state because the hook
      // has to know whether a login is waiting; the flag is re-read on every
      // render, so the interval switches in place without a second request.
      var cadence = ghReact.useState(150000)
      var state = ghUseRemote('homepage/githubState', { options: {} }, {
        refreshMs: cadence[0],
        enabled: enabled !== false,
        paused: paused === true,
      })
      var login = state.data && state.data.login ? state.data.login : null
      var waiting = Boolean(login && (login.state === 'waiting' || login.state === 'preparing'))
      ghReact.useEffect(function () {
        cadence[1](waiting ? 2500 : 150000)
      }, [waiting])
      return state
    }

    /** @returns the user document or null. */
    function ghUserOf(state) { return state && state.data && state.data.user ? state.data.user : null }

    kit.github = {
      ACCENT: GH_ACCENT,
      ensureStyles: ghEnsureStyles,
      bytes: ghBytes,
      when: ghWhen,
      errorText: ghErrorText,
      remoteError: ghRemoteError,
      run: ghRun,
      copy: ghCopy,
      useGithubState: useGithubState,
      userOf: ghUserOf,
      Link: GhLink,
      Avatar: GhAvatar,
      Field: GhField,
      Select: GhSelect,
      TextArea: GhTextArea,
      Tabs: GhTabs,
      Row: GhRow,
      Status: GhStatus,
      Section: GhSection,
      call: ghRemoteCall,
      announce: ghUseAnnounce,
      toast: ghPushToast,
      h: ghH,
      React: ghReact,
      UI: ghUI,
      ICONS: ghICONS,
    }

    dict({
      zh: {
        'gh.when.now': '刚刚',
        'gh.when.minutes': '{count} 分钟前',
        'gh.when.hours': '{count} 小时前',
        'gh.when.days': '{count} 天前',
        'gh.copied': '已复制到剪贴板',
        'gh.error.tls': 'GitHub 证书校验失败。请检查加速器证书是否已加入系统信任，或暂时关闭加速。',
        'gh.error.dns': '无法解析 GitHub 地址，请检查 DNS 或加速器的域名接管。',
        'gh.error.timeout': '连接 GitHub 超时，请检查网络或代理线路。',
        'gh.error.connection': 'GitHub 连接中断或代理端口不可用，请检查代理设置。',
        'gh.error.network': '无法连接 GitHub，请检查网络与代理设置。',
        'gh.error.proxy': 'GitHub 代理地址无效，请填写 HTTP/HTTPS 代理地址。',
        'gh.notConnected': '尚未连接 GitHub 账号',
        'gh.signInFirst': '请先在「GitHub 账号」卡片中完成登录。',
        'gh.open': '在 GitHub 打开',
        'gh.loading': '正在读取…',
        'gh.retry': '重试',
        'gh.private': '私有',
        'gh.public': '公开',
        'gh.none': '暂无',
      },
      en: {
        'gh.when.now': 'just now',
        'gh.when.minutes': '{count} min ago',
        'gh.when.hours': '{count} h ago',
        'gh.when.days': '{count} d ago',
        'gh.copied': 'Copied to the clipboard',
        'gh.error.tls': 'GitHub certificate verification failed. Check the accelerator certificate or turn the accelerator off.',
        'gh.error.dns': 'GitHub could not be resolved. Check DNS or the accelerator host override.',
        'gh.error.timeout': 'GitHub did not answer in time. Check the network or the proxy route.',
        'gh.error.connection': 'The GitHub connection was interrupted or the proxy port is unreachable.',
        'gh.error.network': 'GitHub is unreachable. Check the network and proxy settings.',
        'gh.error.proxy': 'The GitHub proxy address is invalid. Use an HTTP/HTTPS proxy address.',
        'gh.notConnected': 'GitHub is not connected',
        'gh.signInFirst': 'Sign in on the GitHub account card first.',
        'gh.open': 'Open on GitHub',
        'gh.loading': 'Loading…',
        'gh.retry': 'Retry',
        'gh.private': 'Private',
        'gh.public': 'Public',
        'gh.none': 'None',
      },
    })
