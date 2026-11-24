import { createHash } from 'node:crypto'

// Publishing the players' site to GitHub Pages through GitHub's REST API, with no git install
// (docs/PLAYER_ACCESS_PROPOSAL.md section 9). Only api.github.com is ever called, and only the gh-pages branch of
// the one repository the Game Master named is ever written.
//
// Each Publish replaces the branch with a single new commit that has no parent, so only the latest boards exist on
// GitHub. Files GitHub already holds (the page's code and the map sheets, which rarely change) are not uploaded
// again: their git ids are worked out here and compared with the branch as it stands.
//
// The branch is ours only if it carries our marker file with this campaign's site id. Anything else on gh-pages is
// someone else's work, and is never written over without the Game Master saying so.
//
// The token needs one fine-grained permission on that repository: Contents, read and write. GitHub Pages is
// switched on by hand once, after the first Publish (Settings → Pages → Deploy from a branch → gh-pages).

export const API = 'https://api.github.com'
export const BRANCH = 'gh-pages'
export const MARKER = 'rwbm-site.json'

export interface SiteFile {
  path: string
  bytes: Uint8Array
}

export type PublishOutcome =
  | { ok: true; url: string; commit: string; uploaded: number; files: number }
  | { ok: false; message: string; overwrite?: boolean }

export type CheckOutcome = { ok: true; url: string; hasBranch: boolean; ours: boolean | undefined } | { ok: false; message: string }

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; json(): Promise<unknown>; headers?: { get(name: string): string | null } }>

// owner/name, as GitHub allows them.
export function cleanRepo(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const s = value
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(s) && !s.endsWith('/.') && !s.includes('/..') ? s : undefined
}

export const siteUrl = (repo: string): string => {
  const [owner, name] = repo.split('/') as [string, string]
  return name.toLowerCase() === `${owner.toLowerCase()}.github.io` ? `https://${owner.toLowerCase()}.github.io/` : `https://${owner.toLowerCase()}.github.io/${name}/`
}

// The id git gives a file's content.
export const blobSha = (bytes: Uint8Array): string => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')

class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

export class GitHubPages {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: Fetch = fetch as unknown as Fetch
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const response = await this.fetchImpl(`${API}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'recondo-wars-backend-manager',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    const data = (await response.json().catch(() => ({}))) as T
    return { status: response.status, data }
  }

  private async must<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { status, data } = await this.call<T & { message?: string }>(method, path, body)
    if (status >= 200 && status < 300) return data
    throw new GitHubError(status, typeof data?.message === 'string' ? data.message : `GitHub answered ${status}.`)
  }

  // What is on gh-pages now: path → git id, and whether our marker says it is this site. undefined: no branch.
  private async current(repo: string): Promise<{ tree: Map<string, string>; marker?: string } | undefined> {
    const { status, data } = await this.call<{ tree?: { path: string; sha: string; type: string }[]; message?: string }>('GET', `/repos/${repo}/git/trees/${BRANCH}?recursive=1`)
    if (status === 404 || status === 409) return undefined
    if (status < 200 || status >= 300) throw new GitHubError(status, data.message ?? `GitHub answered ${status}.`)
    const tree = new Map((data.tree ?? []).filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]))
    const markerSha = tree.get(MARKER)
    if (!markerSha) return { tree }
    const blob = await this.must<{ content: string }>('GET', `/repos/${repo}/git/blobs/${markerSha}`)
    try {
      const marker = JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8')) as { siteId?: unknown }
      return { tree, ...(typeof marker.siteId === 'string' ? { marker: marker.siteId } : {}) }
    } catch {
      return { tree }
    }
  }

  private explain(error: unknown, repo: string): string {
    if (error instanceof GitHubError) {
      if (error.status === 401) return 'GitHub did not accept the token. It may have expired or been revoked: make a new one and paste it in.'
      if (error.status === 403) return `The token may not write to ${repo}. Give it Contents: read and write on that repository.`
      if (error.status === 404) return `GitHub found no repository ${repo} that the token can see. Check the name, and that the token covers that repository.`
      if (error.status === 409 || /empty/i.test(error.message)) return `The repository ${repo} is empty. On GitHub, add any file to it (or make it again with "Add a README" ticked), then publish again.`
      return `GitHub refused: ${error.message}`
    }
    return `Could not reach GitHub: ${error instanceof Error ? error.message : String(error)}`
  }

  // When the token expires, as GitHub tells it with every answer to a fine-grained token ("2026-12-24 10:00:00 UTC").
  // /rate_limit costs nothing against the limit. undefined when GitHub gives no date (a token without expiry) or
  // cannot be reached.
  async expiry(): Promise<string | undefined> {
    try {
      const response = await this.fetchImpl(`${API}/rate_limit`, {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'recondo-wars-backend-manager' }
      })
      const raw = response.headers?.get('github-authentication-token-expiration')
      if (!raw) return undefined
      const at = Date.parse(raw.replace(' UTC', 'Z').replace(' ', 'T'))
      return Number.isFinite(at) ? new Date(at).toISOString() : undefined
    } catch {
      return undefined
    }
  }

  // Reads only: that the repository is there, the token may write to it, and whose gh-pages is there now.
  async check(repo: string, siteId: string): Promise<CheckOutcome> {
    try {
      const info = await this.must<{ permissions?: { push?: boolean }; private?: boolean }>('GET', `/repos/${repo}`)
      if (info.permissions && info.permissions.push === false) return { ok: false, message: `The token may read ${repo} but not write to it. Give it Contents: read and write.` }
      const now = await this.current(repo)
      return { ok: true, url: siteUrl(repo), hasBranch: now !== undefined, ours: now === undefined ? undefined : now.marker === siteId }
    } catch (error) {
      return { ok: false, message: this.explain(error, repo) }
    }
  }

  // Replaces gh-pages with exactly these files, plus the marker. `overwrite` allows writing over a gh-pages that is
  // not this site's.
  async publish(repo: string, siteId: string, files: SiteFile[], overwrite = false): Promise<PublishOutcome> {
    try {
      const now = await this.current(repo)
      if (now && now.marker !== siteId && !overwrite) {
        return {
          ok: false,
          overwrite: true,
          message: now.marker
            ? `The ${BRANCH} branch of ${repo} holds another campaign's boards. Publishing replaces them.`
            : `The ${BRANCH} branch of ${repo} already holds something this app did not publish. Publishing replaces all of it.`
        }
      }
      const all: SiteFile[] = [...files.filter((f) => f.path !== MARKER), { path: MARKER, bytes: new TextEncoder().encode(JSON.stringify({ siteId })) }]
      let uploaded = 0
      const entries: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = []
      for (const file of all) {
        let sha = blobSha(file.bytes)
        if (!now || ![...now.tree.values()].includes(sha)) {
          const blob = await this.must<{ sha: string }>('POST', `/repos/${repo}/git/blobs`, { content: Buffer.from(file.bytes).toString('base64'), encoding: 'base64' })
          sha = blob.sha
          uploaded++
        }
        entries.push({ path: file.path, mode: '100644', type: 'blob', sha })
      }
      const tree = await this.must<{ sha: string }>('POST', `/repos/${repo}/git/trees`, { tree: entries })
      const commit = await this.must<{ sha: string }>('POST', `/repos/${repo}/git/commits`, { message: 'Publish boards', tree: tree.sha, parents: [] })
      if (now) await this.must('PATCH', `/repos/${repo}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: true })
      else await this.must('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: commit.sha })
      return { ok: true, url: siteUrl(repo), commit: commit.sha, uploaded, files: all.length }
    } catch (error) {
      return { ok: false, message: this.explain(error, repo) }
    }
  }
}
