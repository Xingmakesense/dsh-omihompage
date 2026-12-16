/**
 * Card module: GitHub account — the one place the login lives.
 *
 * The preview answers "am I connected, and as whom". The expanded page carries
 * the whole Device Flow: the one-time OAuth App Client ID, the device code to
 * type on github.com/login/device, the cancel button while a login waits, and
 * the disconnect. No other entry to GitHub exists in this plugin: every other
 * GitHub card reads the connection this card owns.
 *
 * @module dsh-omihompage/cards/github-account
 */
    var ga = kit.github
    var gaH = ga.h
    var gaReact = ga.React
    var gaRuntime = kit.runtime
    var gaDefine = kit.defineCard
    var dict = kit.dict
    var gaIcons = ga.ICONS
    var gaUI = ga.UI
    var gaAnnounce = ga.announce

    var OAUTH_REGISTER_URL = 'https://github.com/settings/applications/new'

    /**
     * The account notice is an annunciator: it speaks when the user has
     * something to do (sign in, finish a waiting login, re-authorize) and is
     * silent while connected.
     */
    function useAccountNotice(api, t, state) {
      var data = state && state.data
      var login = data && data.login
      var notice = null
      if (login && login.state === 'waiting') notice = { level: 'info', text: t('gh.account.notice.waiting', { code: login.code || '' }) }
      else if (login && login.state === 'error') notice = { level: 'error', text: login.message || t('gh.account.notice.failed') }
      else if (data && !data.hasCredential && data.clientId) notice = { level: 'warn', text: t('gh.account.notice.signedOut') }
      else if (data && !data.clientId) notice = { level: 'warn', text: t('gh.account.notice.noClientId') }
      else if (data && data.error && data.code === 'auth') notice = { level: 'error', text: t('gh.account.notice.expired') }
      gaAnnounce(api, 'github-account', notice)
    }

    /** The compact card: who, or an invitation. */
    function AccountCard(props) {
      var api = props.api
      var t = props.t
      var state = ga.useGithubState(true, Boolean(api && api.paused))
      var user = ga.userOf(state)
      gaReact.useEffect(function () {
        return kit.publishReloader('github-account', function (force) { void state.reload(force === true) })
      }, [state.reload])
      useAccountNotice(api, t, state)
      var login = state.data && state.data.login
      if (!state.data && !state.error) return gaH('div', { className: 'ph-hero ph-hero--wait' }, gaH('span', { className: 'ph-hero-value' }, '—'))
      if (user) {
        return gaH('div', { className: 'ph-hero' },
          gaH('div', { className: 'ph-hero-main', style: { flexDirection: 'row', alignItems: 'center', gap: 12 } },
            gaH(ga.Avatar, { src: user.avatar_url, size: 40 }),
            gaH('div', null,
              gaH('span', { className: 'ph-hero-value ph-hero-value--sm ph-gh-mono', style: { display: 'block' } }, '@' + user.login),
              gaH('span', { className: 'ph-hero-label' }, user.name || t('gh.account.connected')))),
          gaH('div', { className: 'ph-hero-side' },
            gaH('span', { className: 'ph-hero-value--ok', style: { fontSize: 'calc(11px * var(--ph-type-scale,1))', fontWeight: 650, display: 'inline-flex', alignItems: 'center', gap: 4 } }, gaIcons.check(13), t('gh.account.connected'))))
      }
      var waiting = login && login.state === 'waiting'
      var preparing = login && login.state === 'preparing'
      var signIn = function () {
        void kit.remoteCall('homepage/githubLoginStart', { options: {} }).catch(function () { void state.reload(true) })
      }
      return gaH('div', { className: 'ph-hero' },
        gaH('div', { className: 'ph-hero-main' },
          gaH('span', { className: 'ph-hero-value ph-hero-value--sm', style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
            gaIcons.github(18), ' ', waiting ? login.code : t('card.github.account.title')),
          gaH('span', { className: 'ph-hero-label' },
            waiting ? t('gh.account.waiting') : preparing ? t('gh.account.preparing') : t('gh.notConnected'))),
        gaH('div', { className: 'ph-hero-side' },
          waiting
            ? gaH('a', { className: 'ph-btn ph-btn--primary', href: 'https://github.com/login/device', target: '_blank', rel: 'noreferrer', style: { textDecoration: 'none' } },
                gaIcons.external(12), ' ', t('gh.account.authorize'))
            : gaH(gaUI.Button, { tone: 'primary', disabled: preparing, onClick: signIn }, gaIcons.github(13), ' ', t('gh.account.signIn'))))
    }

    /** The one-time OAuth App setup, shown until a Client ID is stored. */
    function OauthSetup(props) {
      var t = props.t
      var draft = gaReact.useState('')
      var busy = gaReact.useState('')
      var error = gaReact.useState('')
      var homepagePlaceholder = t('gh.account.setup.homepagePlaceholder')
      var canSave = busy[0] === '' && /^[A-Za-z0-9_.-]{5,120}$/.test(draft[0].trim())
      var saveClientId = function () {
        if (!canSave) return
        void ga.run(function (v) { busy[1](v) }, error[1], t, t('gh.account.saving'), function () {
          return kit.remoteCall('homepage/githubConfigure', { options: { clientId: draft[0].trim() } })
        }).then(function (ok) { if (ok) { ga.toast(t('gh.account.saved'), 'info'); if (props.onSaved) props.onSaved() } })
      }
      return gaH(ga.Section, { title: t('gh.account.setup.title') },
        gaH('ol', { className: 'ph-gh-notice', style: { paddingInlineStart: 18, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 } },
          gaH('li', null, t('gh.account.setup.step1'), ' ', gaH(ga.Link, { href: OAUTH_REGISTER_URL }, t('gh.account.setup.register'))),
          gaH('li', null, t('gh.account.setup.step2'),
            gaH('div', { className: 'ph-gh-actions', style: { marginTop: 4 } }, gaH('code', { className: 'ph-gh-mono' }, homepagePlaceholder), gaH('button', { type: 'button', className: 'ph-btn', onClick: function () { ga.copy(homepagePlaceholder, t) } }, gaIcons.copy(12), t('gh.account.setup.copy')))),
          gaH('li', null, t('gh.account.setup.step3')),
          gaH('li', null, t('gh.account.setup.step4'))),
        gaH('div', { className: 'ph-gh-grid' },
          gaH(ga.Field, { label: t('gh.account.clientId'), value: draft[0], mono: true, placeholder: t('gh.account.clientIdPlaceholder'), hint: t('gh.account.clientIdHint'), disabled: busy[0] !== '', onChange: function (v) { draft[1](v) }, onEnter: saveClientId })),
        gaH(ga.Status, { busy: busy[0], error: error[0] }),
        gaH('div', { className: 'ph-gh-actions' },
          gaH(gaUI.Button, { tone: 'primary', disabled: !canSave, onClick: saveClientId }, t('gh.account.save')))
      )
    }

    /** The device-code panel shown while a login waits for the user. */
    function DeviceLogin(props) {
      var t = props.t
      var login = props.login
      var code = login && login.state === 'waiting' ? login.code : ''
      return gaH(ga.Section, { title: t('gh.account.device.title') },
        gaH('p', { className: 'ph-gh-notice' }, t('gh.account.device.hint')),
        gaH('div', { className: 'ph-gh-actions', style: { justifyContent: 'space-between' } },
          gaH('span', { className: 'ph-gh-code' }, code || '…'),
          gaH('div', { className: 'ph-gh-actions' },
            gaH(gaUI.Button, { disabled: !code, onClick: function () { ga.copy(code, t) } }, gaIcons.copy(12), t('gh.account.device.copy')),
            gaH('a', { className: 'ph-btn ph-btn--primary', href: 'https://github.com/login/device', target: '_blank', rel: 'noreferrer', style: { textDecoration: 'none' } }, gaIcons.external(12), t('gh.account.authorize')),
            gaH(gaUI.Button, { onClick: function () { void kit.remoteCall('homepage/githubLoginCancel', { options: {} }).then(function () { void props.onCancel() }, function () {}) } }, t('gh.account.device.cancel')))),
        login && login.message ? gaH('p', { className: 'ph-gh-notice' }, login.message) : null)
    }

    /** The expanded page. */
    function AccountDetail(props) {
      var api = props.api
      var t = props.t
      ga.ensureStyles()
      var state = ga.useGithubState(true, Boolean(api && api.paused))
      gaReact.useEffect(function () {
        return kit.publishReloader('github-account', function (force) { void state.reload(force === true) })
      }, [state.reload])
      useAccountNotice(api, t, state)
      var data = state.data
      var user = ga.userOf(state)
      var login = data && data.login
      var busy = gaReact.useState('')
      var error = gaReact.useState('')
      var errorText = ga.errorText({ message: ga.remoteError(state, null), code: state.data && state.data.code }, t)

      var waiting = login && (login.state === 'waiting' || login.state === 'preparing')
      var start = function () {
        void ga.run(busy[1], error[1], t, t('gh.account.starting'), function () {
          return kit.remoteCall('homepage/githubLoginStart', { options: {} })
        }).then(function (value) { if (value) void state.reload(true) })
      }
      var logout = function () {
        void ga.run(busy[1], error[1], t, t('gh.account.disconnecting'), function () {
          return kit.remoteCall('homepage/githubLogout', { options: {} })
        }).then(function () { void state.reload(true); ga.toast(t('gh.account.disconnected'), 'info') })
      }

      return gaH('div', { className: 'ph-detail-block ph-gh', style: { '--gh-accent': ga.ACCENT.account } },
        state.error ? gaH('div', { className: 'ph-card-error' }, gaH('strong', null, t('common.error')), gaH('code', null, ga.errorText(state.error, t))) : null,
        !data && !state.error ? gaH('p', { className: 'ph-inline-empty' }, t('gh.loading')) : null,
        user ? gaH(ga.Section, { title: t('gh.account.signedIn.title') },
          gaH('div', { className: 'ph-gh-row is-static' },
            gaH(ga.Avatar, { src: user.avatar_url, size: 48 }),
            gaH('div', { className: 'ph-gh-row-main' },
              gaH('div', { className: 'ph-gh-row-title' }, user.name || user.login, ' ', gaH('span', { className: 'ph-gh-mono', style: { fontWeight: 500, color: 'var(--dsw-alias-label-secondary,#9aa4b2)' } }, '@' + user.login)),
              gaH('div', { className: 'ph-gh-row-meta' }, gaH(ga.Link, { href: user.html_url }, user.html_url.replace('https://', '')))),
            gaH(gaUI.Button, { disabled: busy[0] !== '', onClick: logout }, gaIcons.logout(12), t('gh.account.disconnect'))),
          data.clientId ? gaH('div', { className: 'ph-kv' },
            gaH('div', { className: 'ph-kv-row' }, gaH('span', { className: 'ph-kv-key' }, t('gh.account.clientId')), gaH('span', { className: 'ph-kv-value ph-gh-mono' }, data.clientId)),
            gaH('div', { className: 'ph-kv-row' }, gaH('span', { className: 'ph-kv-key' }, t('gh.account.scope')), gaH('span', { className: 'ph-kv-value ph-gh-mono' }, 'repo offline_access'))) : null)
          : waiting ? gaH(DeviceLogin, { login: login, t: t, onCancel: function () { void state.reload(true) } })
          : gaH(ga.Section, { title: t('gh.account.signIn.title') },
            gaH('p', { className: 'ph-gh-notice' }, t('gh.account.signIn.hint')),
            data && !data.clientId ? gaH(OauthSetup, { t: t, onSaved: function () { void state.reload(true) } }) : null,
            gaH(ga.Status, { busy: busy[0], error: error[0] }),
            gaH('div', { className: 'ph-gh-actions' },
              gaH(gaUI.Button, { tone: 'primary', disabled: busy[0] !== '', onClick: start }, gaIcons.github(14), t('gh.account.signIn')))),
        !user && !waiting && data && data.hasCredential ? gaH(ga.Section, { title: t('gh.account.stale.title') },
          gaH('p', { className: 'ph-gh-notice' }, t('gh.account.stale.hint')),
          gaH(ga.Status, { error: data.error ? errorText : null }),
          gaH('div', { className: 'ph-gh-actions' },
            gaH(gaUI.Button, { onClick: function () { void state.reload(true) } }, gaIcons.refresh(12), t('gh.retry')),
            gaH(gaUI.Button, { onClick: logout }, gaIcons.logout(12), t('gh.account.forget')))) : null,
        user ? null : gaH(ga.Section, { title: t('gh.account.setup.about') },
          gaH('p', { className: 'ph-gh-notice' }, t('gh.account.setup.aboutText')),
          gaH('div', { className: 'ph-gh-actions' }, gaH(ga.Link, { href: OAUTH_REGISTER_URL }, gaIcons.external(12), t('gh.account.setup.register')))),
        gaH(ga.Status, { busy: busy[0] }),
      )
    }

    gaDefine({
      id: 'github-account',
      shipped: true,
      order: 18,
      title: function () { return gaRuntime.t('card.github.account.title') },
      icon: 'github',
      size: { w: 2, h: 1 },
      minSize: { w: 1, h: 1 },
      maxSize: { w: 6, h: 3 },
      accent: ga.ACCENT.account,
      texture: true,
      effects: { outline: 'glow', sheen: false, spotlight: true, ripple: false, float: false },
      refreshMs: 150000,
      content: function (api) { return gaH(AccountCard, { api: api, t: gaRuntime.t }) },
      detail: function (api) { return gaH(AccountDetail, { api: api, t: gaRuntime.t }) },
      detailActions: [
        { id: 'refresh', type: 'combo', label: function () { return gaRuntime.t('common.refresh') }, value: 'read',
          options: [{ value: 'read', label: function () { return gaRuntime.t('common.refresh') } }, { value: 'force', label: function () { return gaRuntime.t('common.force') } }],
          run: function (value) { kit.requestReload('github-account', value === 'force') } },
      ],
    })

    dict({
      zh: {
        'card.github.account.title': 'GitHub 账号',
        'gh.account.connected': '已连接',
        'gh.account.signIn': '登录 GitHub',
        'gh.account.authorize': '打开授权页',
        'gh.account.waiting': '等待授权',
        'gh.account.preparing': '正在获取设备码',
        'gh.account.starting': '正在开始登录',
        'gh.account.disconnect': '断开连接',
        'gh.account.disconnecting': '正在断开',
        'gh.account.disconnected': '已断开 GitHub 连接',
        'gh.account.forget': '清除本地凭据',
        'gh.account.clientId': 'OAuth App Client ID',
        'gh.account.clientIdPlaceholder': '粘贴 Client ID',
        'gh.account.clientIdHint': 'Client ID 是公开标识，不是密钥；无需 Client Secret。',
        'gh.account.save': '保存 Client ID',
        'gh.account.saving': '正在保存',
        'gh.account.saved': 'Client ID 已保存',
        'gh.account.scope': '授权范围',
        'gh.account.signedIn.title': '当前账号',
        'gh.account.signIn.title': '连接你的 GitHub 账号',
        'gh.account.signIn.hint': '点击登录后，在 GitHub 官方页面输入插件显示的设备码并确认。登录使用设备授权，不需要在插件里填写任何密钥。',
        'gh.account.device.title': '设备授权',
        'gh.account.device.hint': '在授权页面输入下面的代码，然后回到这里；授权完成后会自动连接。',
        'gh.account.device.copy': '复制',
        'gh.account.device.cancel': '取消本次登录',
        'gh.account.stale.title': '本机凭据已失效',
        'gh.account.stale.hint': '本机保存的 GitHub 凭据无法使用。可以重试读取，或清除凭据后重新登录。',
        'gh.account.setup.title': '首次登录：配置 GitHub OAuth App',
        'gh.account.setup.register': '打开 OAuth App 注册页',
        'gh.account.setup.copy': '复制示例',
        'gh.account.setup.homepagePlaceholder': 'https://github.com/<你的主页地址>',
        'gh.account.setup.step1': '在 GitHub 注册一个属于你自己的 OAuth App：',
        'gh.account.setup.step2': '「主页 URL」与「重定向 URI」请填写你自己的 GitHub 主页地址（将占位符替换为你的用户名，避免受他人仓库变动影响）：',
        'gh.account.setup.step3': '「应用名称」可随意；「应用描述」留空；通配符保持关闭。',
        'gh.account.setup.step4': '勾选「启用设备流（Enable Device Flow）」后注册，把应用详情里的 Client ID 粘贴到下面保存。',
        'gh.account.setup.about': '关于登录',
        'gh.account.setup.aboutText': '登录走 GitHub 官方设备授权，令牌由系统凭据库加密保存（Windows DPAPI / macOS 钥匙串），不会离开这台机器。授权范围为 repo 与 offline_access，可访问你账号的公开及私有仓库；删除仓库等操作仍只在 GitHub 官网完成。',
        'gh.account.notice.waiting': 'GitHub 等待授权：在授权页输入 {code}',
        'gh.account.notice.failed': 'GitHub 登录失败',
        'gh.account.notice.signedOut': '尚未登录 GitHub',
        'gh.account.notice.noClientId': 'GitHub 尚未配置 Client ID',
        'gh.account.notice.expired': 'GitHub 登录已失效，请重新登录',
      },
      en: {
        'card.github.account.title': 'GitHub account',
        'gh.account.connected': 'Connected',
        'gh.account.signIn': 'Sign in to GitHub',
        'gh.account.authorize': 'Open the authorize page',
        'gh.account.waiting': 'Waiting for authorization',
        'gh.account.preparing': 'Getting a device code',
        'gh.account.starting': 'Starting the login',
        'gh.account.disconnect': 'Disconnect',
        'gh.account.disconnecting': 'Disconnecting',
        'gh.account.disconnected': 'GitHub disconnected',
        'gh.account.forget': 'Forget the local credential',
        'gh.account.clientId': 'OAuth App Client ID',
        'gh.account.clientIdPlaceholder': 'Paste the Client ID',
        'gh.account.clientIdHint': 'The Client ID is a public identifier, not a secret; no Client Secret is needed.',
        'gh.account.save': 'Save Client ID',
        'gh.account.saving': 'Saving',
        'gh.account.saved': 'Client ID saved',
        'gh.account.scope': 'Scopes',
        'gh.account.signedIn.title': 'Signed in as',
        'gh.account.signIn.title': 'Connect your GitHub account',
        'gh.account.signIn.hint': 'After you sign in, type the device code this plugin shows on the GitHub page and confirm. The login uses device authorization and needs no secret typed into the plugin.',
        'gh.account.device.title': 'Device authorization',
        'gh.account.device.hint': 'Type the code below on the authorization page, then come back here; the connection completes on its own.',
        'gh.account.device.copy': 'Copy',
        'gh.account.device.cancel': 'Cancel this login',
        'gh.account.stale.title': 'The local credential is no longer usable',
        'gh.account.stale.hint': 'The GitHub credential stored on this machine cannot be used. Retry the read, or forget it and sign in again.',
        'gh.account.setup.title': 'First time: set up a GitHub OAuth App',
        'gh.account.setup.register': 'Open the OAuth App registration page',
        'gh.account.setup.copy': 'Copy template',
        'gh.account.setup.homepagePlaceholder': 'https://github.com/<your-homepage>',
        'gh.account.setup.step1': 'Register your own OAuth App on GitHub:',
        'gh.account.setup.step2': 'Use your own GitHub homepage URL for both "Homepage URL" and "Authorization callback URL" (replace the placeholder with your username so your setup is independent of any other repository):',
        'gh.account.setup.step3': 'The application name is up to you; leave the description empty and wildcard matching off.',
        'gh.account.setup.step4': 'Tick "Enable Device Flow", register, then paste the Client ID from the app page below and save it.',
        'gh.account.setup.about': 'About the login',
        'gh.account.setup.aboutText': 'The login is GitHub\'s official device authorization. The token is sealed by the system credential store (Windows DPAPI / macOS Keychain) and never leaves this machine. The scopes are repo and offline_access, which cover the public and private repositories of your account; destructive actions such as deleting a repository still happen only on github.com.',
        'gh.account.notice.waiting': 'GitHub is waiting: type {code} on the authorize page',
        'gh.account.notice.failed': 'The GitHub login failed',
        'gh.account.notice.signedOut': 'Not signed in to GitHub',
        'gh.account.notice.noClientId': 'GitHub has no Client ID configured yet',
        'gh.account.notice.expired': 'The GitHub login has expired; sign in again',
      },
    })
