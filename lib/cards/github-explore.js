/**
 * Card module: GitHub explore — search the public repositories and code of
 * GitHub from the wall, and read the Issues and Pull Requests of any public
 * repository as a conversation. Reads only; every result links to GitHub.
 *
 * @module dsh-omihompage/cards/github-explore
 */
    var gx = kit.github
    var gxH = gx.h
    var gxReact = gx.React
    var gxRuntime = kit.runtime
    var gxIcons = gx.ICONS
    var gxUI = gx.UI
    var gxCall = gx.call
    var dict = kit.dict

    var SORTS = [
      { value: '', label: 'best' },
      { value: 'stars', label: 'stars' },
      { value: 'updated', label: 'updated' },
    ]

    /** The compact card: a search box that opens the card on submit. */
    function ExploreCard(props) {
      var t = props.t
      var q = gxReact.useState('')
      return gxH('div', { className: 'ph-hero' },
        gxH('div', { className: 'ph-hero-main', style: { flex: '1 1 auto' } },
          gxH('span', { className: 'ph-hero-value ph-hero-value--sm', style: { display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 6 } }, gxIcons.search(16), ' ', t('card.github.explore.title')),
          gxH('input', { className: 'ph-gh-input ph-gh-mono', value: q[0], placeholder: t('gh.explore.placeholder'), spellCheck: false, 'aria-label': t('gh.explore.query'),
            onChange: function (event) { q[1](event.target.value) },
            onKeyDown: function (event) { if (event.key === 'Enter' && q[0].trim() !== '') { if (props.api) { if (props.api.expand) props.api.expand() } } } })))
    }

    /** The search pane: repositories or code. */
    function SearchPane(props) {
      var t = props.t
      var kind = props.kind
      var q = gxReact.useState(props.initialQuery || '')
      var sort = gxReact.useState('')
      var page = gxReact.useState(1)
      var result = gxReact.useState(null)
      var busy = gxReact.useState('')
      var error = gxReact.useState('')
      var run = function (nextPage) {
        var target = nextPage || 1
        void gx.run(function (v) { busy[1](v) }, error[1], t, t('gh.explore.searching'), function () {
          return gxCall('homepage/githubSearch', { options: { kind: kind, query: q[0], sort: sort[0] || undefined, page: target, perPage: 10 } })
        }).then(function (value) { if (value) { result[1](value); page[1](target) } })
      }
      var rows = result[0] && Array.isArray(result[0].results) ? result[0].results : []
      var list = rows.map(function (item) {
        if (kind === 'repositories') {
          return gxH(gx.Row, { key: item.full_name,
            icon: gxIcons.github(14),
            title: gxH('span', { className: 'ph-gh-mono' }, item.full_name),
            desc: item.description || '',
            meta: [item.language ? gxH('span', { key: 'l' }, item.language) : null, item.license ? gxH('span', { key: 'c' }, item.license) : null,
              gxH('span', { key: 's', style: { display: 'inline-flex', alignItems: 'center', gap: 3 } }, gxIcons.star(11), String(item.stars)),
              gxH('span', { key: 'f', style: { display: 'inline-flex', alignItems: 'center', gap: 3 } }, gxIcons.fork(11), String(item.forks)),
              item.pushed_at ? gxH('span', { key: 'p' }, t('gh.repos.pushed', { when: gx.when(item.pushed_at, t) })) : null],
            trailing: gxH(gx.Link, { href: item.html_url, title: t('gh.open') }, gxIcons.external(13)) })
        }
        return gxH(gx.Row, { key: item.sha + item.path,
          icon: gxIcons.file(14),
          title: gxH('span', { className: 'ph-gh-mono' }, item.repository.full_name + ' / ' + item.path),
          desc: item.fragments && item.fragments[0] ? item.fragments[0].replace(/\s+/g, ' ') : '',
          meta: item.fragments && item.fragments[1] ? [gxH('span', { key: 'm' }, item.fragments[1].replace(/\s+/g, ' '))] : null,
          trailing: gxH(gx.Link, { href: item.html_url, title: t('gh.open') }, gxIcons.external(13)) })
      })
      var head = gxH('div', { className: 'ph-gh-actions', style: { flexWrap: 'wrap' } },
        gxH('input', { className: 'ph-gh-input ph-gh-mono', style: { flex: '1 1 220px' }, value: q[0], placeholder: t('gh.explore.queryPlaceholder'), spellCheck: false, 'aria-label': t('gh.explore.query'),
          onChange: function (event) { q[1](event.target.value) }, onKeyDown: function (event) { if (event.key === 'Enter') run() } }),
        kind === 'repositories' ? gxH(gx.Tabs, { value: sort[0], options: SORTS, onChange: sort[1] }) : null,
        gxH(gxUI.Button, { tone: 'primary', disabled: q[0].trim() === '' || busy[0] !== '', onClick: function () { run() } }, gxIcons.search(12), t('gh.explore.search')))
      return gxH(gx.Section, { title: t(kind === 'repositories' ? 'gh.explore.repos' : 'gh.explore.code') },
        head,
        gxH(gx.Status, { busy: busy[0], error: error[0] }),
        result[0] && rows.length === 0 ? gxH('p', { className: 'ph-gh-notice' }, t('gh.explore.noResults')) : null,
        rows.length > 0 ? gxH('div', { className: 'ph-gh-row-meta', style: { marginBottom: 4 } }, t('gh.explore.total', { count: result[0].total_count }) + (result[0].incomplete_results ? ' · ' + t('gh.explore.partial') : '')) : null,
        gxH('div', { className: 'ph-gh-list' }, list),
        result[0] && result[0].hasMore ? gxH('div', { className: 'ph-gh-actions', style: { marginTop: 6 } }, gxH(gxUI.Button, { disabled: busy[0] !== '', onClick: function () { run(page[0] + 1) } }, t('gh.explore.more'))) : null,
        result[0] && result[0].notice ? gxH('p', { className: 'ph-gh-notice' }, result[0].notice) : null)
    }

    /** The Issues / Pull Requests pane of one public repository. */
    function ThreadsPane(props) {
      var t = props.t
      var repo = gxReact.useState(props.initialRepo || '')
      var kind = gxReact.useState('issue')
      var state = gxReact.useState('all')
      var list = gxReact.useState(null)
      var open = gxReact.useState(null)
      var comments = gxReact.useState(null)
      var busy = gxReact.useState('')
      var error = gxReact.useState('')
      var parts = function (value) { var p = String(value || '').trim().split('/'); return p.length === 2 && p[0] && p[1] ? { owner: p[0], repo: p[1] } : null }
      var target = parts(repo[0])
      var load = function () {
        if (!target) return
        open[1](null); comments[1](null)
        void gx.run(function (v) { busy[1](v) }, error[1], t, t('gh.explore.loadingThreads'), function () {
          return gxCall('homepage/githubThreads', { options: { owner: target.owner, repo: target.repo, kind: kind[0], state: state[0] } })
        }).then(function (value) { if (value) list[1](value) })
      }
      var read = function (thread) {
        void gx.run(function (v) { busy[1](v) }, error[1], t, t('gh.explore.loadingThread'), function () {
          return gxCall('homepage/githubThread', { options: { owner: target.owner, repo: target.repo, kind: kind[0], number: thread.number } })
        }).then(function (value) { if (value) { open[1](value); return gxCall('homepage/githubComments', { options: { owner: target.owner, repo: target.repo, number: thread.number } }) } })
          .then(function (value) { if (value) comments[1](value) })
      }
      var rows = (list[0] && Array.isArray(list[0].threads) ? list[0].threads : []).map(function (thread) {
        return gxH(gx.Row, { key: thread.number,
          icon: kind[0] === 'pr' ? gxIcons.branch(14) : gxIcons.chat(14),
          title: gxH('span', null, '#' + thread.number + ' ', thread.title),
          meta: [gxH(gxUI.Chip, { key: 's', tone: thread.state === 'open' ? 'ok' : undefined }, thread.state),
            thread.comments !== null ? gxH('span', { key: 'c', style: { display: 'inline-flex', alignItems: 'center', gap: 3 } }, gxIcons.chat(11), String(thread.comments)) : null,
            gxH('span', { key: 'u' }, gx.when(thread.updatedAt, t))],
          trailing: gxH(gx.Link, { href: thread.url, title: t('gh.open') }, gxIcons.external(13)),
          onClick: function () { read(thread) } })
      })
      var head = gxH('div', { className: 'ph-gh-actions', style: { flexWrap: 'wrap' } },
        gxH('input', { className: 'ph-gh-input ph-gh-mono', style: { flex: '1 1 180px' }, value: repo[0], placeholder: 'owner/repository', spellCheck: false, 'aria-label': t('gh.explore.repo'),
          onChange: function (event) { repo[1](event.target.value) }, onKeyDown: function (event) { if (event.key === 'Enter') load() } }),
        gxH(gx.Tabs, { value: kind[0], options: [{ value: 'issue', label: 'Issues' }, { value: 'pr', label: 'Pull Requests' }], onChange: function (v) { kind[1](v); list[1](null) } }),
        gxH(gx.Tabs, { value: state[0], options: [{ value: 'all', label: t('gh.explore.all') }, { value: 'open', label: t('gh.explore.open') }, { value: 'closed', label: t('gh.explore.closed') }], onChange: function (v) { state[1](v); list[1](null) } }),
        gxH(gxUI.Button, { tone: 'primary', disabled: !target || busy[0] !== '', onClick: load }, gxIcons.search(12), t('gh.explore.load')))
      var threadView = open[0] ? gxH('div', { className: 'ph-gh-comment', style: { marginTop: 8 } },
        gxH('div', { className: 'ph-gh-comment-head' }, gxH('strong', null, '#' + open[0].number), ' ', open[0].title, ' · ', open[0].author || '', ' · ', gx.when(open[0].createdAt, t),
          gxH('span', { className: 'ph-head-spacer' }), gxH(gx.Link, { href: open[0].url }, gxIcons.external(12), t('gh.open'))),
        gxH('div', { className: 'ph-gh-md' }, open[0].body || t('gh.explore.emptyBody')),
        (comments[0] && Array.isArray(comments[0].comments) ? comments[0].comments : []).map(function (c) {
          return gxH('div', { className: 'ph-gh-comment', key: c.id },
            gxH('div', { className: 'ph-gh-comment-head' }, gxH('strong', null, c.author || ''), ' · ', gx.when(c.createdAt, t)),
            gxH('div', { className: 'ph-gh-md' }, c.body))
        })) : null
      return gxH(gx.Section, { title: t('gh.explore.threads') },
        head,
        gxH(gx.Status, { busy: busy[0], error: error[0] }),
        list[0] && rows.length === 0 ? gxH('p', { className: 'ph-gh-notice' }, t('gh.explore.noThreads')) : null,
        gxH('div', { className: 'ph-gh-list' }, rows),
        threadView)
    }

    /** The expanded page: three tabs. */
    function ExploreDetail(props) {
      var t = props.t
      gx.ensureStyles()
      var state = gx.useGithubState()
      var user = gx.userOf(state)
      var tab = gxReact.useState('repositories')
      var body = tab[0] === 'threads' ? gxH(ThreadsPane, { t: t }) : gxH(SearchPane, { t: t, kind: tab[0] })
      return gxH('div', { className: 'ph-detail-block ph-gh', style: { '--gh-accent': gx.ACCENT.explore } },
        gxH(gx.Tabs, { value: tab[0], onChange: tab[1], options: [
          { value: 'repositories', label: t('gh.explore.repos') }, { value: 'code', label: t('gh.explore.code') }, { value: 'threads', label: t('gh.explore.threads') }] }),
        body,
        !user ? gxH('p', { className: 'ph-gh-notice' }, t('gh.explore.publicOnly')) : null)
    }

    kit.defineCard({
      id: 'github-explore',
      shipped: true,
      order: 21,
      title: function () { return gxRuntime.t('card.github.explore.title') },
      icon: 'search',
      size: { w: 2, h: 1 },
      minSize: { w: 1, h: 1 },
      maxSize: { w: 6, h: 4 },
      accent: gx.ACCENT.explore,
      texture: true,
      effects: { outline: 'glow', sheen: false, spotlight: true, ripple: false, float: false },
      expandable: true,
      content: function (api) { return gxH(ExploreCard, { api: api, t: gxRuntime.t }) },
      detail: function (api) { return gxH(ExploreDetail, { api: api, t: gxRuntime.t }) },
    })

    dict({
      zh: {
        'card.github.explore.title': 'GitHub 发现',
        'gh.explore.placeholder': '搜索公开仓库与代码',
        'gh.explore.query': '关键词',
        'gh.explore.queryPlaceholder': '关键词，或 language:Python stars:>100 license:mit',
        'gh.explore.search': '搜索',
        'gh.explore.searching': '正在搜索',
        'gh.explore.repos': '仓库',
        'gh.explore.code': '代码',
        'gh.explore.threads': 'Issues 与 PR',
        'gh.explore.repo': '仓库',
        'gh.explore.load': '读取',
        'gh.explore.all': '全部',
        'gh.explore.open': '开放',
        'gh.explore.closed': '已关闭',
        'gh.explore.noResults': '没有匹配的结果。',
        'gh.explore.noThreads': '没有符合条件的话题。',
        'gh.explore.total': '共 {count} 项',
        'gh.explore.partial': '结果可能不完整',
        'gh.explore.more': '下一页',
        'gh.explore.loadingThreads': '正在读取话题',
        'gh.explore.loadingThread': '正在读取内容',
        'gh.explore.emptyBody': '（没有正文）',
        'gh.explore.publicOnly': '搜索只覆盖公开项目；代码搜索每分钟最多 10 次。公开不代表具有开源许可证。',
      },
      en: {
        'card.github.explore.title': 'GitHub explore',
        'gh.explore.placeholder': 'Search public repositories and code',
        'gh.explore.query': 'keywords',
        'gh.explore.queryPlaceholder': 'keywords, or language:Python stars:>100 license:mit',
        'gh.explore.search': 'Search',
        'gh.explore.searching': 'Searching',
        'gh.explore.repos': 'Repositories',
        'gh.explore.code': 'Code',
        'gh.explore.threads': 'Issues & PRs',
        'gh.explore.repo': 'repository',
        'gh.explore.load': 'Read',
        'gh.explore.all': 'All',
        'gh.explore.open': 'Open',
        'gh.explore.closed': 'Closed',
        'gh.explore.noResults': 'Nothing matched.',
        'gh.explore.noThreads': 'No thread matched.',
        'gh.explore.total': '{count} results',
        'gh.explore.partial': 'results may be incomplete',
        'gh.explore.more': 'Next page',
        'gh.explore.loadingThreads': 'Loading threads',
        'gh.explore.loadingThread': 'Loading the thread',
        'gh.explore.emptyBody': '(no body)',
        'gh.explore.publicOnly': 'Search covers public projects only, and code search allows 10 requests a minute. Public does not mean open-source.',
      },
    })
