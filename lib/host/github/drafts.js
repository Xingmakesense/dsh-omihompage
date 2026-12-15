/**
 * Drafts the GitHub cards restore after a reload: the new-repository
 * description, and one release title/notes pair per repository. One JSON file
 * in the plugin's storage directory, written atomically.
 *
 * @module dsh-omihompage/host/github/drafts
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

const clean = (s) => String(s ?? '').replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/^[._]+/, '').slice(0, 60) || 'untitled'

export class GitHubDrafts {
  /** @param root - the plugin's GitHub storage directory. */
  constructor(root) { this.file = path.join(root, 'drafts.json') }

  /** @returns the storage key of one draft. */
  key(args) {
    if (args?.kind === 'repository') return 'new-repository'
    if (args.kind === 'release') return 'release:' + clean(args.owner) + '/' + clean(args.repo)
    throw new Error('The draft kind is invalid.')
  }

  async readAll() {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'))
      return data && typeof data === 'object' ? data : {}
    } catch { return {} }
  }

  async writeAll(data) {
    await mkdir(path.dirname(this.file), { recursive: true })
    const temp = this.file + '.tmp'
    await writeFile(temp, JSON.stringify(data), { mode: 0o600 })
    await rename(temp, this.file)
  }

  /** @returns the stored draft, or null. */
  async load(args) {
    const data = await this.readAll()
    return data[this.key(args)] ?? null
  }

  /** Persist one draft. @returns `{ savedAt }`. */
  async save(args) {
    const key = this.key(args)
    const data = await this.readAll()
    const value = args.kind === 'repository'
      ? { kind: 'repository', description: String(args.description ?? '').slice(0, 350) }
      : { kind: 'release', owner: args.owner, repo: args.repo, title: String(args.title ?? '').slice(0, 200), body: String(args.body ?? '').slice(0, 50000) }
    value.updatedAt = new Date().toISOString()
    data[key] = value
    await this.writeAll(data)
    return { savedAt: value.updatedAt }
  }

  /** Forget one draft. */
  async clear(args) {
    const data = await this.readAll()
    delete data[this.key(args)]
    await this.writeAll(data)
    return { ok: true }
  }
}

