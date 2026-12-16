/**
 * Card module: GitHub repositories — the repositories the account can see,
 * each one browsable down to a text file, a new-repository form whose
 * introduction the default model can write from local source, and a
 * commit form that puts local text files into a directory of a branch.
 *
 * @module dsh-omihompage/cards/github-repos
 */
    var gr = kit.github
    var grH = gr.h
    var grReact = gr.React
    var grRuntime = kit.runtime
    var grIcons = gr.ICONS
    var grUI = gr.UI
    var grCall = gr.call
    var dict = kit.dict
    var DRAFT_DELAY = 600

    /** Debounced persistence for the new-repository draft. */
    function useRepoDraft(t, description, setDescription) {
      grReact.useEffect(function () {
        var alive = true
        void grCall('homepage/githubDraftLoad', { options: { kind: 'repository' } }).then(function (draft) {
          if (alive && draft && typeof draft.description === 'string' && description === '') setDescription(draft.description)
        }, function () {})
        return function () { alive = false }
      }, [])
      grReact.useEffect(function () {
        if (description === '') return undefined
        var timer = setTimeout(function () {
          void grCall('homepage/githubDraftSave', { options: { kind: 'repository', description: description } }).catch(function () {})
        }, DRAFT_DELAY)
        return function () { clearTimeout(timer) }
      }, [description])
    }

    /** The compact card: how many repositories, and the most recently pushed. */
    function ReposCard(props) {
      var api = props.api
      var t = props.t
      var paused = Boolean(api && api.paused)
      var state = gr.useGithubState(true, paused)
      var user = gr.userOf(state)
      var remote = kit.useRemote('homepage/githubRepos', { options: { page: 1 } }, { refreshMs: 180000, enabled: Boolean(user), paused: paused })
      grReact.useEffect(function () {
        return kit.publishReloader('github-repos', function (force) {
          void state.reload(force === true)
          void remote.reload(force === true)
        })
      }, [state.reload, remote.reload])
      var repos = remote.data && Array.isArray(remote.data.repositories) ? remote.data.repositories : []
      var error = gr.errorText(gr.remoteError(remote, null), t)
      if (!user) {
        return grH('div', { className: 'ph-hero ph-hero--wait' },
          grH('span', { className: 'ph-hero-value' }, '—'),
          grH('span', { className: 'ph-hero-label' }, state.data && !state.data.hasCredential ? t('gh.signInFirst') : t('gh.loading')))
      }
      if (remote.error && repos.length === 0) {
        return grH('div', { className: 'ph-hero ph-hero--wait' }, grH('span', { className: 'ph-hero-value' }, '—'), grH('span', { className: 'ph-hero-label ph-hero-label--error' }, error))
      }
      var latest = repos.slice().sort(function (a, b) { return String(b.pushed_at || '').localeCompare(String(a.pushed_at || '')) })[0]
      return grH('div', { className: 'ph-hero' },
        grH('div', { className: 'ph-hero-main' },
          grH('span', { className: 'ph-hero-value ph-hero-value--accent' }, String(repos.length)),
          grH('span', { className: 'ph-hero-label' }, t('gh.repos.count'))),
        grH('div', { className: 'ph-hero-side' },
          latest ? grH('span', { className: 'ph-hero-value--sm ph-gh-mono', style: { maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, latest.full_name) : null,
          grH('span', { className: 'ph-hero-label' }, latest ? gr.when(latest.pushed_at, t) : t('gh.none'))))
    }

    /** One repository row. */
    function RepoRow(props) {
      var repo = props.repo
      var t = props.t
      return grH(gr.Row, {
        icon: repo.private ? grIcons.lock(14) : grIcons.github(14),
        title: grH('span', { className: 'ph-gh-mono' }, repo.full_name, ' ', grH(grUI.Chip, { tone: repo.private ? 'warn' : 'ok' }, repo.private ? t('gh.private') : t('gh.public'))),
        desc: repo.description || '',
        meta: [repo.language ? grH('span', { key: 'l' }, repo.language) : null, repo.pushed_at ? grH('span', { key: 'p' }, t('gh.repos.pushed', { when: gr.when(repo.pushed_at, t) })) : null,
          repo.stars ? grH('span', { key: 's', style: { display: 'inline-flex', alignItems: 'center', gap: 3 } }, grIcons.star(11), String(repo.stars)) : null],
        trailing: grH(gr.Link, { href: repo.html_url, title: t('gh.open') }, grIcons.external(13)),
        onClick: props.onOpen,
      })
    }

    /** The file browser of one repository. */
    function Browser(props) {
      var t = props.t
      var repo = props.repo
      var path = grReact.useState('')
      var ref = grReact.useState(repo.default_branch || 'HEAD')
      var refDraft = grReact.useState(repo.default_branch || 'HEAD')
      var commitOpen = grReact.useState(false)
      var remote = kit.useRemote('homepage/githubContents', { options: { owner: repo.owner, repo: repo.name, path: path[0], ref: ref[0] } }, { refreshMs: 0 })
      var data = remote.data
      var error = gr.errorText(gr.remoteError(remote, null), t)
      var crumbs = path[0] === '' ? [] : path[0].split('/')
      var go = function (next) { path[1](next); commitOpen[1](false) }

      var crumb = grH('div', { className: 'ph-gh-actions', style: { flexWrap: 'wrap' } },
        grH('span', { className: 'ph-gh-crumb' },
          grH('button', { type: 'button', onClick: function () { go('') } }, repo.name),
          crumbs.map(function (part, index) {
            var target = crumbs.slice(0, index + 1).join('/')
            return grH('span', { key: target }, ' / ', index === crumbs.length - 1
              ? part
              : grH('button', { type: 'button', onClick: function () { go(target) } }, part))
          })),
        grH('span', { className: 'ph-head-spacer' }),
        grH('span', { className: 'ph-gh-field', style: { flexDirection: 'row', alignItems: 'center', gap: 6 } }, grIcons.branch(13),
          grH('input', { className: 'ph-gh-input ph-gh-mono', style: { width: 150 }, value: refDraft[0], spellCheck: false, 'aria-label': t('gh.repos.branch'),
            onChange: function (event) { refDraft[1](event.target.value) },
            onKeyDown: function (event) { if (event.key === 'Enter') { ref[1](refDraft[0].trim() || 'HEAD'); go('') } } })))

      var body = null
      if (remote.error) body = grH(gr.Status, { error: error })
      else if (!data) body = grH(gr.Status, { busy: t('gh.loading') })
      else if (data.kind === 'directory') {
        var entries = data.entries.slice().sort(function (a, b) { return (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name) })
        body = grH('div', null,
          entries.length === 0 ? grH('p', { className: 'ph-gh-notice' }, t('gh.repos.emptyDir')) : null,
          grH('div', { className: 'ph-gh-list' }, entries.map(function (entry) {
            return grH(gr.Row, {
              key: entry.path,
              icon: entry.type === 'dir' ? grIcons.folder(14) : grIcons.file(14),
              title: grH('span', { className: 'ph-gh-mono' }, entry.name),
              meta: entry.type === 'dir' ? t('gh.repos.folder') : gr.bytes(entry.size),
              onClick: function () { go(entry.path) },
            })
          })),
          grH('hr', { className: 'ph-gh-sep' }),
          grH('div', { className: 'ph-gh-actions' },
            grH(grUI.Button, { onClick: function () { commitOpen[1](!commitOpen[0]) } }, grIcons.upload(12), t('gh.repos.commit.title'))),
          commitOpen[0] ? grH(CommitForm, { repo: repo, ref: ref[0], dir: path[0], baseCommit: data.commit_sha, t: t, onDone: function () { commitOpen[1](false); void remote.reload(true) } }) : null)
      } else if (data.kind === 'file') {
        body = grH('div', { className: 'ph-detail-block' },
          grH('div', { className: 'ph-gh-actions' },
            grH('span', { className: 'ph-gh-row-meta' }, gr.bytes(new TextEncoder().encode(data.content).length), ' · ', t('gh.repos.sha'), ' ', String(data.sha).slice(0, 7)),
            grH('span', { className: 'ph-head-spacer' }),
            grH(gr.Link, { href: data.html_url, title: t('gh.open') }, grIcons.external(12), t('gh.open'))),
          grH('pre', { className: 'ph-pre', style: { maxHeight: '60vh' } }, data.content))
      }

      return grH(gr.Section, { title: repo.full_name,
        head: grH('div', { className: 'ph-gh-actions' },
          grH(gr.Link, { href: repo.html_url, title: t('gh.open') }, grIcons.external(13)),
          grH(grUI.Button, { onClick: function () { void remote.reload(true) } }, grIcons.refresh(12), t('gh.retry')),
          grH(grUI.Button, { onClick: props.onBack }, grIcons.back(12), t('gh.repos.back'))) },
        crumb,
        body)
    }

    function gaSection() { return gr.Section }

    /** Commit local text files into the open directory. */
    function CommitForm(props) {
      var t = props.t
      var paths = grReact.useState('')
      var message = grReact.useState('')
      var busy = grReact.useState('')
      var error = grReact.useState('')
      var ready = paths[0].trim() !== '' && message[0].trim() !== ''
      return grH('div', { className: 'ph-gh-sec', style: { marginTop: 8 } },
        grH('div', { className: 'ph-gh-grid' },
          grH(gr.Field, { label: t('gh.repos.commit.paths'), textarea: true, rows: 3, value: paths[0], disabled: busy[0] !== '',
            placeholder: t('gh.repos.commit.pathsPlaceholder'), hint: t('gh.repos.commit.pathsHint'), onChange: paths[1] }),
          grH(gr.Field, { label: t('gh.repos.commit.message'), value: message[0], disabled: busy[0] !== '', placeholder: t('gh.repos.commit.messagePlaceholder'), onChange: message[1] })),
        grH(gr.Status, { busy: busy[0], error: error[0] }),
        grH('div', { className: 'ph-gh-actions' },
          grH(grUI.Button, { tone: 'primary', disabled: !ready || busy[0] !== '',
            onClick: function () {
              void gr.run(busy[1], error[1], t, t('gh.repos.commit.running'), function () {
                return grCall('homepage/githubCommitLocal', { options: { owner: props.repo.owner, repo: props.repo.name, branch: props.ref, baseCommit: props.baseCommit, dir: props.dir, paths: paths[0], message: message[0] } })
              }).then(function (result) {
                if (!result) return
                gr.toast(t('gh.repos.commit.done', { sha: String(result.sha).slice(0, 7) }), 'info')
                paths[1](''); message[1]('')
                if (props.onDone) props.onDone()
              })
            } }, grIcons.check(12), t('gh.repos.commit.submit'))))
    }

    /** The new-repository form with the AI introduction. */
    function NewRepoForm(props) {
      var t = props.t
      var user = props.user
      var name = grReact.useState('')
      var description = grReact.useState('')
      var isPrivate = grReact.useState(false)
      var paths = grReact.useState('')
      var busy = grReact.useState('')
      var error = grReact.useState('')
      var ok = grReact.useState('')
      useRepoDraft(t, description[0], description[1])
      var nameError = name[0] === '' ? '' : !/^[A-Za-z0-9_.-]{1,100}$/.test(name[0]) || name[0] === '.' || name[0] === '..' ? t('gh.repos.new.nameError') : ''
      var ready = name[0] !== '' && !nameError && busy[0] === ''
      var generate = function () {
        void gr.run(busy[1], error[1], t, t('gh.repos.new.generating'), function () {
          return grCall('homepage/githubCopy', { options: { kind: 'program', paths: paths[0], repoName: name[0], existingDescription: description[0] } })
        }).then(function (result) { if (result) description[1](result.text) })
      }
      var create = function () {
        void gr.run(busy[1], error[1], t, t('gh.repos.new.creating'), function () {
          return grCall('homepage/githubCreateRepository', { options: { name: name[0], description: description[0], private: isPrivate[0] } })
        }).then(function (result) {
          if (!result) return
          ok[1](result.html_url)
          gr.toast(t('gh.repos.new.done'), 'info')
          name[1](''); description[1]('')
          if (props.onCreated) props.onCreated()
        })
      }
      return grH(gaSection(), { title: t('gh.repos.new.title'), head: ok[0] ? grH(gr.Link, { href: ok[0] }, grIcons.external(12), t('gh.open')) : null },
        grH('div', { className: 'ph-gh-grid' },
          grH(gr.Field, { label: t('gh.repos.new.name'), value: name[0], mono: true, disabled: busy[0] !== '', placeholder: 'my-plugin', hint: nameError || t('gh.repos.new.nameHint', { owner: user.login }), onChange: name[1] }),
          grH(gr.Field, { label: t('gh.repos.new.visibility') },
            grH('div', { className: 'ph-gh-tabs', role: 'radiogroup' }, [false, true].map(function (value) {
              return grH('button', { key: String(value), type: 'button', role: 'radio', 'aria-checked': isPrivate[0] === value, className: 'ph-gh-tab' + (isPrivate[0] === value ? ' is-active' : ''),
                onClick: function () { isPrivate[1](value) } }, value ? grH('span', null, grIcons.lock(11), ' ', t('gh.private')) : grH('span', null, grIcons.github(11), ' ', t('gh.public')))
            })))),
        grH(gr.Field, { label: t('gh.repos.new.description'), textarea: true, rows: 3, value: description[0], disabled: busy[0] !== '', placeholder: t('gh.repos.new.descriptionPlaceholder'), onChange: description[1] }),
        grH(gr.Field, { label: t('gh.repos.new.sources'), textarea: true, rows: 2, value: paths[0], disabled: busy[0] !== '', placeholder: t('gh.repos.new.sourcesPlaceholder'), hint: t('gh.repos.new.sourcesHint'), onChange: paths[1] }),
        grH(gr.Status, { busy: busy[0], error: error[0] }),
        grH('div', { className: 'ph-gh-actions' },
          grH(grUI.Button, { disabled: busy[0] !== '' || paths[0].trim() === '', onClick: generate }, grIcons.spark(12), t('gh.repos.new.generate')),
          grH('span', { className: 'ph-head-spacer' }),
          grH(grUI.Button, { tone: 'primary', disabled: !ready, onClick: create }, grIcons.plus(12), isPrivate[0] ? t('gh.repos.new.createPrivate') : t('gh.repos.new.createPublic'))))
    }

    /** The expanded page. */
    function ReposDetail(props) {
      var api = props.api
      var t = props.t
      gr.ensureStyles()
      var state = gr.useGithubState(true, Boolean(api && api.paused))
      var user = gr.userOf(state)
      var page = grReact.useState(1)
      var remote = kit.useRemote('homepage/githubRepos', { options: { page: page[0] } }, { refreshMs: 0, enabled: Boolean(user) })
      var pages = grReact.useState({})
      var selected = grReact.useState(null)
      var creating = grReact.useState(false)
      var refresh = function () { pages[1]({}); page[1](1); void remote.reload(true) }
      grReact.useEffect(function () {
        return kit.publishReloader('github-repos', function (force) {
          void state.reload(force === true)
          refresh()
        })
      }, [state.reload, remote.reload])
      grReact.useEffect(function () {
        if (remote.data && remote.data.page) pages[1](function (prev) { var next = Object.assign({}, prev); next[remote.data.page] = remote.data; return next })
      }, [remote.data])
      var all = Object.keys(pages[0]).map(Number).sort(function (a, b) { return a - b }).reduce(function (out, n) { return out.concat(pages[0][n].repositories || []) }, [])
      var hasMore = Object.keys(pages[0]).length > 0 && pages[0][Math.max.apply(null, Object.keys(pages[0]).map(Number))].hasMore
      if (!user) return grH('div', { className: 'ph-detail-block ph-gh', style: { '--gh-accent': gr.ACCENT.repos } }, grH('p', { className: 'ph-inline-empty' }, t('gh.signInFirst')))
      return grH('div', { className: 'ph-detail-block ph-gh', style: { '--gh-accent': gr.ACCENT.repos } },
        selected[0] ? grH(Browser, { repo: selected[0], t: t, onBack: function () { selected[1](null) } })
          : grH(gaSection(), { title: t('gh.repos.list.title'), head: grH('div', { className: 'ph-gh-actions' },
              grH(grUI.Button, { onClick: function () { creating[1](!creating[0]) } }, grIcons.plus(12), t('gh.repos.new.title')),
              grH(grUI.Button, { onClick: refresh }, grIcons.refresh(12), t('gh.retry'))) },
            all.length === 0 && remote.error ? grH(gr.Status, { error: gr.errorText(gr.remoteError(remote, null), t) }) : null,
            all.length === 0 && !remote.error && remote.busy ? grH(gr.Status, { busy: t('gh.loading') }) : null,
            all.length === 0 && !remote.error && !remote.busy ? grH('p', { className: 'ph-gh-notice' }, t('gh.repos.list.empty')) : null,
            grH('div', { className: 'ph-gh-list' }, all.map(function (repo) { return grH(RepoRow, { key: repo.full_name, repo: repo, t: t, onOpen: function () { selected[1](repo) } }) })),
            hasMore ? grH('div', { className: 'ph-gh-actions', style: { marginTop: 6 } }, grH(grUI.Button, { disabled: remote.busy, onClick: function () { page[1](page[0] + 1) } }, t('gh.repos.list.more'))) : null),
        creating[0] ? grH(NewRepoForm, { user: user, t: t, onCreated: refresh }) : null)
    }

    kit.defineCard({
      id: 'github-repos',
      shipped: true,
      order: 19,
      title: function () { return grRuntime.t('card.github.repos.title') },
      icon: 'github',
      size: { w: 2, h: 1 },
      minSize: { w: 1, h: 1 },
      maxSize: { w: 6, h: 4 },
      accent: gr.ACCENT.repos,
      texture: true,
      effects: { outline: 'glow', sheen: false, spotlight: true, ripple: false, float: false },
      refreshMs: 180000,
      content: function (api) { return grH(ReposCard, { api: api, t: grRuntime.t }) },
      detail: function (api) { return grH(ReposDetail, { api: api, t: grRuntime.t }) },
      detailActions: [
        { id: 'refresh', type: 'combo', label: function () { return grRuntime.t('common.refresh') }, value: 'read',
          options: [{ value: 'read', label: function () { return grRuntime.t('common.refresh') } }, { value: 'force', label: function () { return grRuntime.t('common.force') } }],
          run: function (value) { kit.requestReload('github-repos', value === 'force') } },
      ],
    })

    dict({
      zh: {
        'card.github.repos.title': 'GitHub 仓库',
        'gh.repos.count': '仓库',
        'gh.repos.pushed': '推送于 {when}',
        'gh.repos.back': '返回仓库列表',
        'gh.repos.branch': '分支',
        'gh.repos.folder': '文件夹',
        'gh.repos.emptyDir': '空目录',
        'gh.repos.sha': '提交',
        'gh.repos.list.title': '我的仓库',
        'gh.repos.list.empty': '这个账号下还没有可显示的仓库。',
        'gh.repos.list.more': '加载更多',
        'gh.repos.new.title': '新建仓库',
        'gh.repos.new.name': '仓库名称',
        'gh.repos.new.nameHint': '将创建为 {owner}/<名称>；自动初始化 README。',
        'gh.repos.new.nameError': '仅支持英文字母、数字、连字符（-）、下划线（_）和英文句点（.），最多 100 个字符。',
        'gh.repos.new.visibility': '可见性',
        'gh.repos.new.description': '仓库介绍',
        'gh.repos.new.descriptionPlaceholder': '一句话说明这个仓库做什么',
        'gh.repos.new.sources': '传入源码（可选）',
        'gh.repos.new.sourcesPlaceholder': '本地源码目录或文件、README、源码 ZIP 的绝对路径，每行一个',
        'gh.repos.new.sourcesHint': '只读取文本，不运行程序；发送给 Harness 当前默认模型生成介绍。',
        'gh.repos.new.generate': 'AI 生成介绍',
        'gh.repos.new.generating': '正在生成介绍',
        'gh.repos.new.createPublic': '创建公开仓库',
        'gh.repos.new.createPrivate': '创建私有仓库',
        'gh.repos.new.creating': '正在创建仓库',
        'gh.repos.new.done': '仓库已创建',
        'gh.repos.commit.title': '提交本地文件到此目录',
        'gh.repos.commit.paths': '本地文件路径',
        'gh.repos.commit.pathsPlaceholder': '每行一个文本文件的绝对路径',
        'gh.repos.commit.pathsHint': '只提交文本文件（合计不超过 2 MiB），文件名作为仓库内路径。',
        'gh.repos.commit.message': '提交说明',
        'gh.repos.commit.messagePlaceholder': '说明这次改动',
        'gh.repos.commit.submit': '提交',
        'gh.repos.commit.running': '正在提交',
        'gh.repos.commit.done': '已提交 {sha}',
      },
      en: {
        'card.github.repos.title': 'GitHub repositories',
        'gh.repos.count': 'repositories',
        'gh.repos.pushed': 'pushed {when}',
        'gh.repos.back': 'Back to the list',
        'gh.repos.branch': 'branch',
        'gh.repos.folder': 'folder',
        'gh.repos.emptyDir': 'Empty directory',
        'gh.repos.sha': 'commit',
        'gh.repos.list.title': 'My repositories',
        'gh.repos.list.empty': 'This account has no repository to show yet.',
        'gh.repos.list.more': 'Load more',
        'gh.repos.new.title': 'New repository',
        'gh.repos.new.name': 'Repository name',
        'gh.repos.new.nameHint': 'Created as {owner}/<name> with an initial README.',
        'gh.repos.new.nameError': 'Letters, digits, "-", "_" and "." only, up to 100 characters.',
        'gh.repos.new.visibility': 'Visibility',
        'gh.repos.new.description': 'Description',
        'gh.repos.new.descriptionPlaceholder': 'One line on what this repository does',
        'gh.repos.new.sources': 'Feed it source (optional)',
        'gh.repos.new.sourcesPlaceholder': 'Absolute paths of local source files, a README or a source ZIP, one per line',
        'gh.repos.new.sourcesHint': 'Only text is read, nothing is run; it is sent to the Harness default model to write the description.',
        'gh.repos.new.generate': 'Write with AI',
        'gh.repos.new.generating': 'Writing the description',
        'gh.repos.new.createPublic': 'Create public repository',
        'gh.repos.new.createPrivate': 'Create private repository',
        'gh.repos.new.creating': 'Creating the repository',
        'gh.repos.new.done': 'Repository created',
        'gh.repos.commit.title': 'Commit local files here',
        'gh.repos.commit.paths': 'Local file paths',
        'gh.repos.commit.pathsPlaceholder': 'One absolute path per line, text files only',
        'gh.repos.commit.pathsHint': 'Text files only (2 MiB in total); each file name becomes its path in the repository.',
        'gh.repos.commit.message': 'Commit message',
        'gh.repos.commit.messagePlaceholder': 'Describe the change',
        'gh.repos.commit.submit': 'Commit',
        'gh.repos.commit.running': 'Committing',
        'gh.repos.commit.done': 'Committed {sha}',
      },
    })
