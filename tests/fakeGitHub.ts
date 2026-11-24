import { blobSha, type Fetch } from '../src/main/github'

// A stand-in for GitHub's REST API, enough for publishing: the repository, git blobs, trees, commits and the
// gh-pages ref. It keeps every request so a test can read what would have been sent.

export interface FakeRequest {
  method: string
  path: string
  body?: string
  headers: Record<string, string>
}

export class FakeGitHub {
  readonly requests: FakeRequest[] = []
  readonly blobs = new Map<string, Uint8Array>()
  readonly trees = new Map<string, { path: string; sha: string }[]>()
  readonly commits = new Map<string, { tree: string; parents: string[]; message: string }>()
  branch: string | undefined
  // What the next calls should fail with, if anything.
  status: { repo?: number; push?: boolean; empty?: boolean } = {}
  private next = 1

  constructor(
    readonly repo = 'me/team-boards',
    readonly token = 'github_pat_TESTTOKEN0123456789abcdef'
  ) {}

  // The files on gh-pages now, path → text.
  files(): Record<string, string> {
    if (!this.branch) return {}
    const commit = this.commits.get(this.branch)!
    return Object.fromEntries(this.trees.get(commit.tree)!.map((e) => [e.path, new TextDecoder().decode(this.blobs.get(e.sha)!)]))
  }

  // Puts something on gh-pages that this app did not publish.
  seedForeign(): void {
    const bytes = new TextEncoder().encode('<h1>my blog</h1>')
    const sha = blobSha(bytes)
    this.blobs.set(sha, bytes)
    this.trees.set('t0', [{ path: 'index.html', sha }])
    this.commits.set('c0', { tree: 't0', parents: [], message: 'blog' })
    this.branch = 'c0'
  }

  readonly fetch: Fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    const path = url.replace('https://api.github.com', '')
    this.requests.push({ method, path, headers: init.headers ?? {}, ...(init.body !== undefined ? { body: init.body } : {}) })
    const reply = (status: number, data: unknown) => ({ status, json: async () => data })
    if (!url.startsWith('https://api.github.com/')) return reply(400, { message: 'wrong host' })
    if (init.headers?.Authorization !== `Bearer ${this.token}`) return reply(401, { message: 'Bad credentials' })
    const base = `/repos/${this.repo}`
    if (!path.startsWith(base)) return reply(404, { message: 'Not Found' })
    if (this.status.repo) return reply(this.status.repo, { message: 'Nope' })
    const rest = path.slice(base.length)
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}

    if (rest === '' && method === 'GET') return reply(200, { full_name: this.repo, permissions: { push: this.status.push ?? true } })
    if (this.status.empty) return reply(409, { message: 'Git Repository is empty.' })
    if (rest === '/git/trees/gh-pages?recursive=1' && method === 'GET') {
      if (!this.branch) return reply(404, { message: 'Not Found' })
      const tree = this.trees.get(this.commits.get(this.branch)!.tree)!
      return reply(200, { tree: tree.map((e) => ({ ...e, type: 'blob', mode: '100644' })), truncated: false })
    }
    const blob = rest.match(/^\/git\/blobs\/([0-9a-f]+)$/)
    if (blob && method === 'GET') {
      const bytes = this.blobs.get(blob[1]!)
      return bytes ? reply(200, { content: Buffer.from(bytes).toString('base64'), encoding: 'base64' }) : reply(404, { message: 'Not Found' })
    }
    if (rest === '/git/blobs' && method === 'POST') {
      const bytes = new Uint8Array(Buffer.from(String(body.content), 'base64'))
      const sha = blobSha(bytes)
      this.blobs.set(sha, bytes)
      return reply(201, { sha })
    }
    if (rest === '/git/trees' && method === 'POST') {
      const entries = (body.tree as { path: string; sha: string }[]).map((e) => ({ path: e.path, sha: e.sha }))
      if (entries.some((e) => !this.blobs.has(e.sha))) return reply(422, { message: 'Invalid tree info' })
      const sha = `t${this.next++}`
      this.trees.set(sha, entries)
      return reply(201, { sha })
    }
    if (rest === '/git/commits' && method === 'POST') {
      const sha = `c${this.next++}`
      this.commits.set(sha, { tree: String(body.tree), parents: body.parents as string[], message: String(body.message) })
      return reply(201, { sha })
    }
    if (rest === '/git/refs' && method === 'POST') {
      if (this.branch) return reply(422, { message: 'Reference already exists' })
      this.branch = String(body.sha)
      return reply(201, { ref: body.ref })
    }
    if (rest === '/git/refs/heads/gh-pages' && method === 'PATCH') {
      if (!this.branch) return reply(422, { message: 'Reference does not exist' })
      if (body.force !== true) return reply(422, { message: 'Update is not a fast forward' })
      this.branch = String(body.sha)
      return reply(200, {})
    }
    return reply(404, { message: `No fake for ${method} ${rest}` })
  }
}
