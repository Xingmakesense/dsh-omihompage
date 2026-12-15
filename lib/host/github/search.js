/**
 * Public search and repository conversations (Issues and Pull Requests).
 * GET-only: search never writes, and the public search is forced to
 * `is:public` on the way in and filtered to public on the way out.
 *
 * @module dsh-omihompage/host/github/search
 */
import { repoPath } from './client.js'

const THREAD_PAGE = 20
const THREAD_STATES = new Set(['all', 'open', 'closed'])

function positiveInteger(value, label) {
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error(label + ' is invalid.')
  return Number(value)
}

function threadKind(value) {
  if (value === 'issue' || value === 'pr') return value
  throw new Error('The thread kind is invalid.')
}

function bodyText(value) {
  if (typeof value !== 'string') return ''
  return value.length > 65536 ? value.slice(0, 65536) + '\n… (read the rest on GitHub)' : value
}

function repository(r) {
  return {
    owner: r.owner?.login, name: r.name, full_name: r.full_name, html_url: r.html_url, default_branch: r.default_branch ?? 'HEAD',
    description: r.description?.slice(0, 400) ?? null, language: r.language ?? null, stars: r.stargazers_count ?? 0, forks: r.forks_count ?? 0,
    updated_at: r.updated_at ?? null, pushed_at: r.pushed_at ?? null, license: r.license?.spdx_id ?? null, archived: r.archived === true,
    topics: r.topics?.slice(0, 10) ?? [],
  }
}

/**
 * Search public repositories or code.
 * @param client - the REST client.
 * @param kind - `'repositories'` or `'code'`.
 * @param args - `{ query, page?, perPage?, sort?, order? }`.
 * @returns the search document.
 */
export async function searchGitHub(client, kind, args = {}) {
  const { query, page = 1, perPage = 10, sort, order = 'desc' } = args
  if (!['repositories', 'code'].includes(kind)) throw new Error('The search kind is invalid.')
  if (typeof query !== 'string' || !query.trim() || /[\x00-\x1f]/.test(query)) throw new Error('Enter a search term.')
  if (/\bis\s*:\s*(?:private|internal)\b/i.test(query)) throw new Error('The site search covers public projects only. Remove the private/internal condition.')
  const q = query.trim() + ' is:public'
  if (q.length > 256) throw new Error('The search is too long. Keep it under 246 characters.')
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > 30 || !Number.isInteger(page) || page < 1 || (page - 1) * perPage >= 1000) {
    throw new Error('Each page holds 1 to 30 items and one search pages through its first 1000.')
  }
  if (!['asc', 'desc'].includes(order)) throw new Error('The sort order is invalid.')
  if (sort !== undefined && (kind !== 'repositories' || !['stars', 'forks', 'updated', 'help-wanted-issues'].includes(sort))) {
    throw new Error('The sort field is invalid; code search ranks by relevance.')
  }
  const params = new URLSearchParams({ q, page: String(page), per_page: String(perPage) })
  if (sort) { params.set('sort', sort); params.set('order', order) }
  const response = await client.request('/search/' + kind + '?' + params, { headers: { Accept: 'application/vnd.github.text-match+json' } })
  if (!Array.isArray(response.items) || !Number.isFinite(response.total_count)) throw new Error('GitHub returned a malformed search result.')
  const isPublic = (repo) => repo?.private === false && (!repo.visibility || repo.visibility === 'public')
  const visible = response.items.filter((item) => isPublic(kind === 'repositories' ? item : item.repository))
  return {
    kind, query: q, page, perPage, total_count: response.total_count, incomplete_results: response.incomplete_results === true,
    hasMore: page * perPage < Math.min(response.total_count, 1000), filteredNonPublic: response.items.length - visible.length,
    results: visible.map((item) => (kind === 'repositories' ? repository(item) : {
      name: item.name, path: item.path, sha: item.sha, html_url: item.html_url, repository: repository(item.repository),
      fragments: (item.text_matches ?? []).filter((m) => typeof m.fragment === 'string').slice(0, 2).map((m) => m.fragment.slice(0, 400)),
    })),
    notice: kind === 'code'
      ? 'REST code search mostly covers default branches and files under 384 KB, at most 10 requests a minute. Read a match before drawing conclusions.'
      : 'Public does not mean open-source. Check the license and the LICENSE file.',
  }
}

function threadSummary(row, path, kind, number) {
  return {
    number, title: row.title, state: row.state, comments: Number.isInteger(row.comments) ? row.comments : null, updatedAt: row.updated_at,
    url: 'https://github.com' + path.slice('/repos'.length) + (kind === 'pr' ? '/pull/' : '/issues/') + number,
  }
}

/** @returns one page of a repository's Issues or Pull Requests, newest activity first. */
export async function listThreads(client, args) {
  const path = repoPath(args)
  const kind = threadKind(args.kind)
  const state = args.state ?? 'all'
  if (!THREAD_STATES.has(state)) throw new Error('The thread state is invalid.')
  const page = positiveInteger(args.page ?? 1, 'page')
  if ((page - 1) * THREAD_PAGE >= 1000) throw new Error('Only the first 1000 threads are reachable.')
  const query = 'repo:' + path.slice('/repos/'.length) + ' is:' + kind + (state === 'all' ? '' : ' is:' + state)
  const params = new URLSearchParams({ q: query, sort: 'updated', order: 'desc', page, per_page: THREAD_PAGE })
  const result = await client.request('/search/issues?' + params)
  if (!Array.isArray(result.items) || !Number.isFinite(result.total_count)) throw new Error('GitHub returned a malformed thread list.')
  const expected = ('https://api.github.com' + path).toLowerCase()
  const threads = result.items
    .filter((row) => row?.repository_url?.toLowerCase() === expected && Boolean(row.pull_request) === (kind === 'pr') && Number.isSafeInteger(row.number) && row.number > 0)
    .map((row) => threadSummary(row, path, kind, row.number))
  return { threads, page, incomplete: result.incomplete_results === true || threads.length < result.items.length, hasMore: page * THREAD_PAGE < Math.min(result.total_count, 1000) }
}

/** @returns one Issue or Pull Request with its body. */
export async function readThread(client, args) {
  const path = repoPath(args)
  const kind = threadKind(args.kind)
  const number = positiveInteger(args.number, 'thread number')
  const row = await client.request(path + '/issues/' + number)
  if (row?.number !== number || Boolean(row.pull_request) !== (kind === 'pr')) throw new Error('GitHub returned a different thread than the one requested.')
  return { ...threadSummary(row, path, kind, number), author: row.user?.login ?? null, createdAt: row.created_at, body: bodyText(row.body) }
}

/** @returns one page of a thread's comments. */
export async function listComments(client, args) {
  const path = repoPath(args)
  const number = positiveInteger(args.number, 'thread number')
  const page = positiveInteger(args.page ?? 1, 'page')
  const response = await client.request(path + '/issues/' + number + '/comments?' + new URLSearchParams({ page, per_page: THREAD_PAGE }), { raw: true })
  const rows = await response.json()
  if (!Array.isArray(rows)) throw new Error('GitHub returned a malformed comment list.')
  return {
    page, hasMore: /(?:^|;)\s*rel="next"/i.test(response.headers.get('link') ?? ''),
    comments: rows.map((row) => ({ id: row.id, author: row.user?.login ?? null, createdAt: row.created_at, body: bodyText(row.body) })),
  }
}
