/**
 * Card module: GitHub releases — publish a version of one of your own
 * repositories: the tag, the title, the notes (both writable by the default
 * model from the README and the latest commits), and the installer assets,
 * which are read straight from a local path so no copy is ever staged. The
 * form is the preview: what it shows is exactly what "Publish" creates.
 *
 * @module dsh-omihompage/cards/github-release
 */
    var gf = kit.github
    var gfH = gf.h
    var gfReact = gf.React
    var gfRuntime = kit.runtime
    var gfIcons = gf.ICONS
    var gfUI = gf.UI
    var gfCall = gf.call
    var dict = kit.dict
    var DRAFT_DELAY = 700

    /** The compact card: the newest release of the selected repository. */
    function ReleaseCard(props) {
      var api = props.api
      var t = props.t
      var paused = Boolean(api && api.paused)
      var state = gf.useGithubState(true, paused)
      var user = gf.userOf(state)
      var picked = pickOf(api)
      var remote = kit.useRemote('homepage/githubReleases', { options: { owner: picked.owner, repo: picked.repo } }, { refreshMs: 0, enabled: Boolean(user) && picked.owner !== '', paused: paused })
      gfReact.useEffect(function () {
        return kit.publishReloader('github-release', function (force) {
          void state.reload(force === true)
          if (picked.owner !== '') void remote.reload(force === true)
        })
      }, [state.reload, remote.reload, picked.owner, picked.repo])
      var list = Array.isArray(remote.data) ? remote.data : []
      var latest = list.find(function (r) { return !r.draft }) || list[0] || null
      if (!user) return gfH('div', { className: 'ph-hero ph-hero--wait' }, gfH('span', { className: 'ph-hero-value' }, '—'), gfH('span', { className: 'ph-hero-label' }, state.data && !state.data.hasCredential ? t('gh.signInFirst') : t('gh.loading')))
      if (!picked.owner) return gfH('div', { className: 'ph-hero ph-hero--wait' }, gfH('span', { className: 'ph-hero-value' }, '—'), gfH('span', { className: 'ph-hero-label' }, t('gh.release.pick')))
      if (remote.error) return gfH('div', { className: 'ph-hero ph-hero--wait' }, gfH('span', { className: 'ph-hero-value' }, '—'), gfH('span', { className: 'ph-hero-label ph-hero-label--error' }, gf.errorText(remote.error, t)))
      if (!remote.data) return gfH('div', { className: 'ph-hero ph-hero--wait' }, gfH('span', { className: 'ph-hero-value' }, '—'))
      if (!latest) return gfH('div', { className: 'ph-hero' },
        gfH('div', { className: 'ph-hero-main' }, gfH('span', { className: 'ph-hero-value ph-hero-value--sm' }, picked.owner + '/' + picked.repo), gfH('span', { className: 'ph-hero-label' }, t('gh.release.none'))))
      return gfH('div', { className: 'ph-hero' },
        gfH('div', { className: 'ph-hero-main' },
          gfH('span', { className: 'ph-hero-value ph-hero-value--accent ph-gh-mono', title: latest.name || latest.tag_name }, latest.tag_name),
          gfH('span', { className: 'ph-hero-label' }, latest.name && latest.name !== latest.tag_name ? latest.name : picked.repo)),
        gfH('div', { className: 'ph-hero-side' },
          gfH('span', { className: 'ph-hero-value ph-hero-value--sm' }, String(latest.assets.length)),
          gfH('span', { className: 'ph-hero-label' }, latest.published_at ? gf.when(latest.published_at, t) : t('gh.release.assets'))))
    }

    function apiOf(props) { return props.api }
    function pickOf(api) {
      var value = api && typeof api.control === 'function' ? api.control('repo') : ''
      var text = typeof value === 'string' ? value : ''
      var parts = text.split('/')
      return parts.length === 2 && parts[0] && parts[1] ? { owner: parts[0], repo: parts[1] } : { owner: '', repo: '' }
    }

    /** Persist the release draft of one repository, debounced. */
    function useReleaseDraft(owner, repo, fields, onRestore) {
      var key = owner + '/' + repo
      gfReact.useEffect(function () {
        if (!owner) return undefined
        var alive = true
        void gfCall('homepage/githubDraftLoad', { options: { kind: 'release', owner: owner, repo: repo } }).then(function (draft) {
          if (alive && draft) onRestore(draft)
        }, function () {})
        return function () { alive = false }
      }, [key])
      gfReact.useEffect(function () {
        if (!owner || fields.body === '' && fields.title === '' && fields.tag === '') return undefined
        var timer = setTimeout(function () {
          void gfCall('homepage/githubDraftSave', { options: { kind: 'release', owner: owner, repo: repo, tag: fields.tag, title: fields.title, body: fields.body } }).catch(function () {})
        }, DRAFT_DELAY)
        return function () { clearTimeout(timer) }
      }, [key, fields.tag, fields.title, fields.body])
    }

    /** The publishing form. */
    function ReleaseForm(props) {
      var t = props.t
      var pick = props.pick
      var remote = props.remote
      var tag = gfReact.useState('')
      var title = gfReact.useState('')
      var body = gfReact.useState('')
      var branch = gfReact.useState(props.defaultBranch || '')
      var draft = gfReact.useState(false)
      var prerelease = gfReact.useState(false)
      var busy = gfReact.useState('')
      var error = gfReact.useState('')
      var published = gfReact.useState(null)
      var fields = { tag: tag[0], title: title[0], body: body[0] }
      useReleaseDraft(pick.owner, pick.repo, fields, function (saved) {
        if (typeof saved.tag === 'string') tag[1](saved.tag)
        if (typeof saved.title === 'string') title[1](saved.title)
        if (typeof saved.body === 'string') body[1](saved.body)
      })
      var ai = function (kind) {
        void gf.run(busy[1], error[1], t, t(kind === 'title' ? 'gh.release.aiTitleBusy' : 'gh.release.aiBodyBusy'), function () {
          return gfCall('homepage/githubCopy', { options: { kind: kind, owner: pick.owner, repo: pick.repo, tag: tag[0], branch: branch[0], title: title[0], body: body[0] } })
        }).then(function (result) { if (result) { if (kind === 'title') title[1](result.text); else body[1](result.text) } })
      }
      var publish = function () {
        void gf.run(busy[1], error[1], t, t('gh.release.publishing'), function () {
          return gfCall('homepage/githubCreateRelease', { options: { owner: pick.owner, repo: pick.repo, tag_name: tag[0], name: title[0], body: body[0], target_commitish: branch[0] || undefined, draft: draft[0], prerelease: prerelease[0] } })
        }).then(function (result) {
          if (!result) return
          published[1](result)
          gf.toast(t('gh.release.published', { tag: result.tag_name }), 'info')
          tag[1](''); title[1](''); body[1]('')
          void remote.reload(true)
        })
      }
      var ready = tag[0].trim() !== '' && busy[0] === ''
      return gfH(gf.Section, { title: t('gh.release.form.title'), head: published[0] ? gfH(gf.Link, { href: published[0].html_url }, gfIcons.external(12), t('gh.open')) : null },
        gfH('div', { className: 'ph-gh-grid' },
          gfH(gf.Field, { label: t('gh.release.tag'), value: tag[0], mono: true, disabled: busy[0] !== '', placeholder: 'v1.0.0', hint: t('gh.release.tagHint'), onChange: tag[1] }),
          gfH(gf.Field, { label: t('gh.release.target'), value: branch[0], mono: true, disabled: busy[0] !== '', placeholder: props.defaultBranch || 'main', onChange: branch[1] }),
          gfH(gf.Field, { label: t('gh.release.title'), value: title[0], disabled: busy[0] !== '', placeholder: t('gh.release.titlePlaceholder'), onChange: title[1] },
            gfH('div', { className: 'ph-gh-actions' }, gfH(gfUI.Button, { disabled: busy[0] !== '', onClick: function () { ai('title') } }, gfIcons.spark(12), t('gh.release.aiTitle'))))),
        gfH(gf.Field, { label: t('gh.release.notes'), textarea: true, rows: 8, value: body[0], disabled: busy[0] !== '', placeholder: t('gh.release.notesPlaceholder'), onChange: body[1] },
          gfH('div', { className: 'ph-gh-actions' }, gfH(gfUI.Button, { disabled: busy[0] !== '', onClick: function () { ai('body') } }, gfIcons.spark(12), t('gh.release.aiNotes')))),
        gfH('div', { className: 'ph-gh-actions' },
          gfH('label', { className: 'ph-gh-toggle' + (draft[0] ? ' is-on' : '') }, gfH('input', { type: 'checkbox', checked: draft[0], onChange: function (event) { draft[1](event.target.checked) } }), ' ', t('gh.release.draft')),
          gfH('label', { className: 'ph-gh-toggle' + (prerelease[0] ? ' is-on' : '') }, gfH('input', { type: 'checkbox', checked: prerelease[0], onChange: function (event) { prerelease[1](event.target.checked) } }), ' ', t('gh.release.prerelease')),
          gfH('span', { className: 'ph-head-spacer' }),
          gfH(gfUI.Button, { tone: 'primary', disabled: !ready, onClick: publish }, gfIcons.tag(12), draft[0] ? t('gh.release.saveDraft') : t('gh.release.publish'))),
        gfH(gf.Status, { busy: busy[0], error: error[0] }))
    }

    /** Upload one local file as an asset of one release. */
    function AssetForm(props) {
      var t = props.t
      var path = gfReact.useState('')
      var busy = gfReact.useState('')
      var error = gfReact.useState('')
      return gfH('div', { className: 'ph-gh-sec', style: { marginTop: 8, padding: '10px 12px' } },
        gfH('div', { className: 'ph-gh-grid', style: { gridTemplateColumns: '1fr auto', alignItems: 'end' } },
          gfH(gf.Field, { label: t('gh.release.assetPath'), value: path[0], mono: true, disabled: busy[0] !== '', placeholder: t('gh.release.assetPlaceholder'), hint: t('gh.release.assetHint'), onChange: path[1] }),
          gfH(gfUI.Button, { tone: 'primary', disabled: path[0].trim() === '' || busy[0] !== '',
            onClick: function () {
              void gf.run(busy[1], error[1], t, t('gh.release.uploading'), function () {
                return gfCall('homepage/githubAssetUpload', { options: { owner: props.pick.owner, repo: props.pick.repo, releaseId: props.releaseId, path: path[0] } })
              }).then(function (result) { if (result) { gf.toast(t('gh.release.uploaded', { name: result.name }), 'info'); path[1](''); if (props.onDone) props.onDone() } })
            } }, gfIcons.upload(12), t('gh.release.upload'))),
        gfH(gf.Status, { busy: busy[0], error: error[0] }))
    }

    /** One existing release. */
    function ReleaseRow(props) {
      var t = props.t
      var r = props.release
      var open = gfReact.useState(false)
      return gfH('div', { className: 'ph-gh-comment' },
        gfH('div', { className: 'ph-gh-comment-head' },
          gfH('strong', { className: 'ph-gh-mono' }, r.tag_name),
          r.draft ? gfH(gfUI.Chip, { tone: 'warn' }, t('gh.release.draft')) : null,
          r.prerelease ? gfH(gfUI.Chip, { tone: 'warn' }, t('gh.release.prerelease')) : null,
          r.published_at ? gfH('span', null, gf.when(r.published_at, t)) : null,
          gfH('span', { className: 'ph-head-spacer' }),
          gfH(gf.Link, { href: r.html_url }, gfIcons.external(12), t('gh.open'))),
        r.name && r.name !== r.tag_name ? gfH('div', { className: 'ph-gh-row-title' }, r.name) : null,
        gfH('div', { className: 'ph-gh-actions', style: { flexWrap: 'wrap', marginTop: 4 } },
          r.assets.map(function (asset) { return gfH(gf.Link, { key: asset.id, href: asset.browser_download_url, title: asset.name }, gfIcons.download(11), ' ', asset.name, ' ', gfH('span', { className: 'ph-gh-row-meta' }, gf.bytes(asset.size))) }),
          r.assets.length === 0 ? gfH('span', { className: 'ph-gh-row-meta' }, t('gh.release.noAssets')) : null,
          gfH('span', { className: 'ph-head-spacer' }),
          gfH(gfUI.Button, { onClick: function () { open[1](!open[0]) } }, gfIcons.upload(11), ' ', t('gh.release.upload'))),
        open[0] ? gfH(AssetForm, { pick: props.pick, releaseId: r.id, t: t, onDone: function () { open[1](false); if (props.onRefresh) props.onRefresh() } }) : null)
    }

    /** The expanded page. */
    function ReleaseDetail(props) {
      var t = props.t
      gf.ensureStyles()
      var api = props.api
      var state = gf.useGithubState(true, Boolean(api && api.paused))
      var user = gf.userOf(state)
      var pick = pickOf(api)
      var page = gfReact.useState(1)
      var pages = gfReact.useState({})
      var repos = kit.useRemote('homepage/githubRepos', { options: { page: page[0] } }, { refreshMs: 0, enabled: Boolean(user) })
      gfReact.useEffect(function () {
        if (repos.data && repos.data.page) {
          pages[1](function (prev) {
            var next = Object.assign({}, prev)
            next[repos.data.page] = repos.data
            return next
          })
        }
      }, [repos.data])
      var loadedRepos = Object.keys(pages[0]).map(Number).sort(function (a, b) { return a - b })
        .reduce(function (out, n) { return out.concat(pages[0][n].repositories || []) }, [])
      var sourceRepos = loadedRepos.length > 0 ? loadedRepos : (repos.data && Array.isArray(repos.data.repositories) ? repos.data.repositories : [])
      var seenNames = Object.create(null)
      var mine = sourceRepos.filter(function (r) {
        if (!r || !r.full_name || seenNames[r.full_name]) return false
        seenNames[r.full_name] = true
        return Boolean(user && (r.owner.toLowerCase() === user.login.toLowerCase() || r.canPush === true))
      })
      var hasMoreRepos = Object.keys(pages[0]).length > 0
        ? Boolean(pages[0][Math.max.apply(null, Object.keys(pages[0]).map(Number))].hasMore)
        : Boolean(repos.data && repos.data.hasMore)
      var chosen = pick.owner === '' && mine.length > 0 ? { owner: mine[0].owner, repo: mine[0].name } : pick
      var chosenFull = chosen.owner !== '' ? chosen.owner + '/' + chosen.repo : ''
      var selectOptions = [{ value: '', label: t('gh.release.pick') }]
      if (chosenFull !== '' && !mine.some(function (r) { return r.full_name === chosenFull })) {
        selectOptions.push({ value: chosenFull, label: chosenFull })
      }
      selectOptions = selectOptions.concat(mine.map(function (r) { return { value: r.full_name, label: r.full_name + (r.private ? ' · ' + t('gh.private') : '') } }))
      var remote = kit.useRemote('homepage/githubReleases', { options: { owner: chosen.owner, repo: chosen.repo } }, { refreshMs: 0, enabled: Boolean(user) && chosen.owner !== '' })
      gfReact.useEffect(function () {
        return kit.publishReloader('github-release', function (force) {
          void state.reload(force === true)
          void repos.reload(force === true)
          if (chosen.owner !== '') void remote.reload(force === true)
        })
      }, [state.reload, repos.reload, remote.reload, chosen.owner, chosen.repo])
      var list = Array.isArray(remote.data) ? remote.data : []
      if (!user) return gfH('div', { className: 'ph-detail-block ph-gh', style: { '--gh-accent': gf.ACCENT.release } }, gfH('p', { className: 'ph-inline-empty' }, t('gh.signInFirst')))
      var matchedRepo = mine.find(function (r) { return r.full_name === chosenFull }) || {}
      return gfH('div', { className: 'ph-detail-block ph-gh', style: { '--gh-accent': gf.ACCENT.release } },
        gfH(gf.Section, { title: t('gh.release.target'), head: hasMoreRepos ? gfH(gfUI.Button, { disabled: repos.busy, onClick: function () { page[1](page[0] + 1) } }, t('gh.release.moreRepos')) : null },
          gfH(gf.Select, { label: t('gh.release.repository'), value: chosenFull, disabled: repos.busy && mine.length === 0,
            options: selectOptions,
            onChange: function (value) { if (api && typeof api.setControl === 'function') api.setControl('repo', value) } }),
          gfH('p', { className: 'ph-gh-notice' }, t('gh.release.onlyOwn'))),
        chosen.owner === '' ? gfH('p', { className: 'ph-inline-empty' }, mine.length === 0 && !repos.busy ? t('gh.release.noOwn') : t('gh.release.pickHint'))
          : gfH(gf.Section, { title: t('gh.release.form.title') + ' · ' + chosenFull, head: gfH(gf.Link, { href: 'https://github.com/' + chosenFull + '/releases', title: t('gh.open') }, gfIcons.external(12), t('gh.release.onGithub')) },
            gfH(ReleaseForm, { key: chosenFull, pick: chosen, remote: remote, defaultBranch: matchedRepo.default_branch || '', t: t })),
        gfH(gf.Section, { title: t('gh.release.existing'), head: gfH('div', { className: 'ph-gh-actions' },
            gfH(gfUI.Button, { disabled: remote.busy || chosen.owner === '', onClick: function () { void remote.reload(true) } }, gfIcons.refresh(12), t('gh.retry'))) },
          chosen.owner === '' ? null : remote.error ? gfH(gf.Status, { error: gf.errorText(remote.error, t) }) : !remote.data ? gfH(gf.Status, { busy: t('gh.loading') })
            : list.length === 0 ? gfH('p', { className: 'ph-gh-notice' }, t('gh.release.none')) : list.map(function (r) { return gfH(ReleaseRow, { key: r.id, release: r, pick: chosen, t: t, onRefresh: function () { void remote.reload(true) } }) })))
    }

    kit.defineCard({
      id: 'github-release',
      shipped: true,
      order: 20,
      title: function () { return gfRuntime.t('card.github.release.title') },
      icon: 'tag',
      size: { w: 2, h: 1 },
      minSize: { w: 1, h: 1 },
      maxSize: { w: 6, h: 4 },
      accent: gf.ACCENT.release,
      texture: true,
      effects: { outline: 'glow', sheen: false, spotlight: true, ripple: false, float: false },
      refreshMs: 180000,
      content: function (api) { return gfH(ReleaseCard, { api: api, t: gfRuntime.t }) },
      detail: function (api) { return gfH(ReleaseDetail, { api: api, t: gfRuntime.t }) },
      detailActions: [
        { id: 'refresh', type: 'combo', label: function () { return gfRuntime.t('common.refresh') }, value: 'read',
          options: [{ value: 'read', label: function () { return gfRuntime.t('common.refresh') } }, { value: 'force', label: function () { return gfRuntime.t('common.force') } }],
          run: function (value) { kit.requestReload('github-release', value === 'force') } },
        // Stored per-card repository target ("owner/repo"); rendered by the in-page selector.
        { id: 'repo', type: 'text', hidden: true, value: '' },
      ],
    })

    dict({
      zh: {
        'card.github.release.title': 'GitHub 发布',
        'gh.release.pick': '选择仓库',
        'gh.release.pickHint': '在上方选择一个你拥有的仓库，即可发布版本。',
        'gh.release.repository': '发布到',
        'gh.release.moreRepos': '加载更多仓库',
        'gh.release.onlyOwn': '列出你有写权限的仓库；发布需要写权限。',
        'gh.release.noOwn': '这个账号下还没有你拥有的仓库。',
        'gh.release.none': '还没有发布过版本',
        'gh.release.assets': '个附件',
        'gh.release.form.title': '发布新版本',
        'gh.release.tag': '版本标签',
        'gh.release.tagHint': '例如 v1.0.0；标签不存在时会自动创建。',
        'gh.release.target': '目标分支',
        'gh.release.title': '版本标题',
        'gh.release.titlePlaceholder': '留空则使用版本标签',
        'gh.release.notes': '更新说明',
        'gh.release.notesPlaceholder': 'Markdown；可点「AI 更新说明」从 README 与最近提交整理',
        'gh.release.aiTitle': 'AI 标题',
        'gh.release.aiNotes': 'AI 更新说明',
        'gh.release.aiTitleBusy': '正在生成标题',
        'gh.release.aiBodyBusy': '正在整理更新说明',
        'gh.release.draft': '保存为草稿',
        'gh.release.prerelease': '预发布',
        'gh.release.publish': '发布版本',
        'gh.release.saveDraft': '保存草稿',
        'gh.release.publishing': '正在发布',
        'gh.release.published': '已发布 {tag}',
        'gh.release.existing': '已有版本',
        'gh.release.onGithub': '在 GitHub 查看',
        'gh.release.noAssets': '没有附件',
        'gh.release.upload': '上传附件',
        'gh.release.uploading': '正在上传',
        'gh.release.uploaded': '已上传 {name}',
        'gh.release.assetPath': '本机文件路径',
        'gh.release.assetPlaceholder': '安装包或压缩包的绝对路径，例如 D:\\build\\app-1.0.0.exe',
        'gh.release.assetHint': '直接从本机读取并上传，不复制、不暂存；单个文件小于 2 GiB。',
      },
      en: {
        'card.github.release.title': 'GitHub releases',
        'gh.release.pick': 'Choose a repository',
        'gh.release.pickHint': 'Pick one of your own repositories above to publish a version.',
        'gh.release.repository': 'Publish to',
        'gh.release.moreRepos': 'Load more repositories',
        'gh.release.onlyOwn': 'Lists repositories you can push to; publishing needs write access.',
        'gh.release.noOwn': 'This account owns no repository yet.',
        'gh.release.none': 'No release yet',
        'gh.release.assets': 'assets',
        'gh.release.form.title': 'Publish a new version',
        'gh.release.tag': 'Tag',
        'gh.release.tagHint': 'For example v1.0.0; the tag is created when it does not exist.',
        'gh.release.target': 'Target branch',
        'gh.release.title': 'Title',
        'gh.release.titlePlaceholder': 'Empty uses the tag',
        'gh.release.notes': 'Release notes',
        'gh.release.notesPlaceholder': 'Markdown; "AI notes" drafts it from the README and the latest commits',
        'gh.release.aiTitle': 'AI title',
        'gh.release.aiNotes': 'AI notes',
        'gh.release.aiTitleBusy': 'Writing the title',
        'gh.release.aiBodyBusy': 'Drafting the notes',
        'gh.release.draft': 'Save as draft',
        'gh.release.prerelease': 'Pre-release',
        'gh.release.publish': 'Publish release',
        'gh.release.saveDraft': 'Save draft',
        'gh.release.publishing': 'Publishing',
        'gh.release.published': 'Published {tag}',
        'gh.release.existing': 'Existing releases',
        'gh.release.onGithub': 'Releases on GitHub',
        'gh.release.noAssets': 'No assets',
        'gh.release.upload': 'Upload an asset',
        'gh.release.uploading': 'Uploading',
        'gh.release.uploaded': 'Uploaded {name}',
        'gh.release.assetPath': 'Local file path',
        'gh.release.assetPlaceholder': 'Absolute path of the installer or archive, e.g. D:\\build\\app-1.0.0.exe',
        'gh.release.assetHint': 'Read and uploaded straight from this machine — never copied or staged; one file under 2 GiB.',
      },
    })
