// Deploying the players' inbox, a Cloudflare Worker on the free plan (docs/PLAYER_ACCESS_PROPOSAL.md section 10.3),
// and reading it. Only api.cloudflare.com and the Worker's own workers.dev address are ever called.
//
// The token needs, on the Game Master's account: Workers Scripts (Edit) and Workers KV Storage (Edit), plus Account
// Settings (Read) to find the account. Cloudflare's "Edit Cloudflare Workers" template has all three.
//
// The account must already have its workers.dev name, which Cloudflare asks for the first time Workers & Pages is
// opened in the dashboard. The app does not pick one for the Game Master.

export const CF_API = 'https://api.cloudflare.com/client/v4'
const COMPATIBILITY_DATE = '2025-06-01'

export type CfFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | FormData }) => Promise<{ status: number; json(): Promise<unknown>; text?(): Promise<string> }>

export interface InboxSettings {
  url: string
  key: string
  account: string
  script: string
  namespace: string
}

export type DeployOutcome = { ok: true; inbox: InboxSettings; accountName: string } | { ok: false; message: string }

interface CfEnvelope<T> {
  success?: boolean
  result?: T
  errors?: { code?: number; message?: string }[]
}

export class CloudflareWorkers {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: CfFetch = fetch as unknown as CfFetch
  ) {}

  private async call<T>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
    const response = await this.fetchImpl(`${CF_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(form ? { body: form } : body !== undefined ? { body: JSON.stringify(body) } : {})
    })
    const data = (await response.json().catch(() => ({}))) as CfEnvelope<T>
    if (response.status >= 200 && response.status < 300 && data.success !== false) return data.result as T
    const message = data.errors?.map((e) => e.message).filter(Boolean).join('; ') || `Cloudflare answered ${response.status}.`
    throw Object.assign(new Error(message), { status: response.status })
  }

  private explain(error: unknown): string {
    const status = (error as { status?: number }).status
    const message = error instanceof Error ? error.message : String(error)
    if (status === 401 || status === 403 || /authenticat|authoriz/i.test(message))
      return 'Cloudflare did not accept the token, or it lacks a permission. Make it from the "Edit Cloudflare Workers" template, then paste it again.'
    if (status === undefined) return `Could not reach Cloudflare: ${message}`
    return `Cloudflare refused: ${message}`
  }

  // Puts the Worker up (or replaces it) with its KV namespace, secret and allowed origin, and switches on its
  // workers.dev address. `existing` reuses the namespace and key of an inbox set up before, so nothing waiting in
  // it is lost.
  async deploy(options: { script: string; source: string; origin: string; key: string; existing?: InboxSettings }): Promise<DeployOutcome> {
    try {
      const accounts = await this.call<{ id: string; name: string }[]>('GET', '/accounts?per_page=50')
      const account = (options.existing && accounts.find((a) => a.id === options.existing!.account)) || accounts[0]
      if (!account) return { ok: false, message: 'The token can see no Cloudflare account. Give it Account Settings (Read), or use the "Edit Cloudflare Workers" template.' }
      const subdomain = await this.call<{ subdomain?: string }>('GET', `/accounts/${account.id}/workers/subdomain`).catch(() => ({ subdomain: undefined }))
      if (!subdomain.subdomain)
        return { ok: false, message: 'Your Cloudflare account has no workers.dev name yet. In the Cloudflare dashboard, open Workers & Pages once and choose one, then press Set up the inbox again.' }

      const title = `${options.script}-inbox`
      let namespace = options.existing?.namespace
      if (!namespace) {
        const namespaces = await this.call<{ id: string; title: string }[]>('GET', `/accounts/${account.id}/storage/kv/namespaces?per_page=1000`)
        namespace = namespaces.find((n) => n.title === title)?.id ?? (await this.call<{ id: string }>('POST', `/accounts/${account.id}/storage/kv/namespaces`, { title })).id
      }

      const form = new FormData()
      const metadata = {
        main_module: 'index.js',
        compatibility_date: COMPATIBILITY_DATE,
        bindings: [
          { type: 'kv_namespace', name: 'INBOX', namespace_id: namespace },
          { type: 'secret_text', name: 'INBOX_KEY', text: options.key },
          { type: 'plain_text', name: 'ALLOW_ORIGIN', text: options.origin }
        ]
      }
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
      form.append('index.js', new Blob([options.source], { type: 'application/javascript+module' }), 'index.js')
      await this.call('PUT', `/accounts/${account.id}/workers/scripts/${options.script}`, undefined, form)
      await this.call('POST', `/accounts/${account.id}/workers/scripts/${options.script}/subdomain`, { enabled: true })
      return { ok: true, accountName: account.name, inbox: { url: `https://${options.script}.${subdomain.subdomain}.workers.dev`, key: options.key, account: account.id, script: options.script, namespace } }
    } catch (error) {
      return { ok: false, message: this.explain(error) }
    }
  }
}

// --- Reading the inbox ---------------------------------------------------------------------------------------------

export type InboxFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; json(): Promise<unknown> }>

export type InboxRead = { ok: true; messages: { key: string; text: string }[]; more: boolean } | { ok: false; message: string }

export async function readInbox(inbox: InboxSettings, fetchImpl: InboxFetch = fetch as unknown as InboxFetch): Promise<InboxRead> {
  try {
    const response = await fetchImpl(`${inbox.url}/inbox`, { headers: { Authorization: `Bearer ${inbox.key}` } })
    if (response.status === 401) return { ok: false, message: 'The inbox did not accept the app’s key. Set the inbox up again.' }
    if (response.status !== 200) return { ok: false, message: `The inbox answered ${response.status}. It may take a minute to start after it is set up.` }
    const data = (await response.json()) as { messages?: { key: string; text: string }[]; more?: boolean }
    return { ok: true, messages: Array.isArray(data.messages) ? data.messages : [], more: data.more === true }
  } catch (error) {
    return { ok: false, message: `Could not reach the inbox: ${error instanceof Error ? error.message : String(error)}` }
  }
}

export async function ackInbox(inbox: InboxSettings, keys: string[], fetchImpl: InboxFetch = fetch as unknown as InboxFetch): Promise<boolean> {
  if (keys.length === 0) return true
  try {
    const response = await fetchImpl(`${inbox.url}/ack`, { method: 'POST', headers: { Authorization: `Bearer ${inbox.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ keys }) })
    return response.status === 200
  } catch {
    return false
  }
}

// Tells the inbox which live marks are settled (docs: worker/index.js, POST /live/settle): taken in and published in
// that version of the site, or refused. An inbox from before live marks answers 404; nothing is lost by that.
export async function settleLive(inbox: InboxSettings, keys: string[], version: number, fetchImpl: InboxFetch = fetch as unknown as InboxFetch): Promise<boolean> {
  if (keys.length === 0) return true
  try {
    const response = await fetchImpl(`${inbox.url}/live/settle`, { method: 'POST', headers: { Authorization: `Bearer ${inbox.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ keys, version }) })
    return response.status === 200 || response.status === 404
  } catch {
    return false
  }
}

// Where the Worker posts its receipts: per sign-in lookup, the team's name and its Discord webhook. An inbox put up
// before receipts existed answers 404, and must be set up again.
// What the app tells the inbox (POST /config, docs/OPEN_BOARDS_PROPOSAL.md sections 7 and 8): each code's lookup and
// who holds it (their name and team, for receipts and for the page's sign-in check; never their signing key), the
// group's channel for receipts (when receipts are on), each shown campaign's name by its key, the site's address, when
// it was last published, the Discord application's public key, and each paired Discord account's /me line.
export interface InboxConfig {
  // `as`: the name the holder's marks are signed with in each shown campaign (by its key) where it is not `name`, so the
  // page knows which marks are theirs and live marks carry the name the published ones will.
  lookups: Record<string, { name: string; team?: string; as?: Record<string, string> }>
  hook?: string
  campaigns: Record<string, string>
  me: Record<string, string>
  site?: string
  publishedAt?: string
  discordKey?: string
}

export async function configureInbox(inbox: InboxSettings, config: InboxConfig, fetchImpl: InboxFetch = fetch as unknown as InboxFetch): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetchImpl(`${inbox.url}/config`, { method: 'POST', headers: { Authorization: `Bearer ${inbox.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(config) })
    if (response.status === 200) return { ok: true }
    if (response.status === 404) return { ok: false, message: 'The inbox is older than this app. Press Set Up the Inbox again to update it.' }
    if (response.status === 401) return { ok: false, message: 'The inbox did not accept the app’s key. Set the inbox up again.' }
    return { ok: false, message: `The inbox answered ${response.status}.` }
  } catch (error) {
    return { ok: false, message: `Could not reach the inbox: ${error instanceof Error ? error.message : String(error)}` }
  }
}

// Whether the Cloudflare token still works, and when it expires (most never do). Reads only.
export async function verifyCloudflareToken(token: string, fetchImpl: CfFetch = fetch as unknown as CfFetch): Promise<{ ok: boolean; message: string; expires?: string } | undefined> {
  try {
    const response = await fetchImpl(`${CF_API}/user/tokens/verify`, { headers: { Authorization: `Bearer ${token}` } })
    const data = (await response.json().catch(() => ({}))) as { success?: boolean; result?: { status?: string; expires_on?: string } }
    if (response.status === 401 || response.status === 403 || data.success === false) return { ok: false, message: 'Cloudflare no longer accepts the token' }
    if (data.result?.status && data.result.status !== 'active') return { ok: false, message: `the token is ${data.result.status}` }
    return { ok: true, message: 'working', ...(data.result?.expires_on ? { expires: new Date(data.result.expires_on).toISOString() } : {}) }
  } catch {
    // Cloudflare out of reach says nothing about the token.
    return undefined
  }
}

// Whether the inbox answers, and can still keep what players send: with its key it writes one small note of its own. An
// inbox from before only says it answers.
export async function inboxAnswers(inbox: InboxSettings, fetchImpl: InboxFetch = fetch as unknown as InboxFetch): Promise<{ ok: boolean; message: string }> {
  try {
    const response = await fetchImpl(`${inbox.url}/`, { headers: { Authorization: `Bearer ${inbox.key}` } })
    if (response.status === 503) return { ok: false, message: 'the inbox answers but cannot keep messages, so nothing players send arrives. Cloudflare’s free allowance for the day may be used up; it starts again at midnight UTC' }
    if (response.status === 401) return { ok: false, message: 'the inbox did not accept the app’s key: set it up again' }
    return response.status === 200 ? { ok: true, message: 'answering' } : { ok: false, message: `the inbox answered ${response.status}: set it up again` }
  } catch (error) {
    return { ok: false, message: `cannot reach the inbox (${error instanceof Error ? error.message : String(error)})` }
  }
}
