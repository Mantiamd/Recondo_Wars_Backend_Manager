import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KeyStore } from '../src/main/ai/keyStore'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { OpenBoardsService } from '../src/main/openBoards'
import { PlayerAccessService, type PlayerAccessOptions } from '../src/main/playerAccess'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { SiteStore } from '../src/main/storage/siteStore'
import { WorldStore } from '../src/main/storage/worldStore'
import type { Roster, RosterMember, RosterTeam } from '../src/shared/roster'
import worker, { type InboxEnv, type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import type { CfFetch } from '../src/main/cloudflare'
import type { TeamBoard } from '../src/shared/board'
import { campaignFile, deriveKeys, INDEX_FILE, signSubmission, type CampaignFile, type SignInKeys, type SiteIndex, type Submission, type SubmissionKind } from '../src/shared/boardCrypto'
import { FakeGitHub } from './fakeGitHub'

// The open boards (docs/OPEN_BOARDS_PROPOSAL.md) for tests: a data folder in the temp folder with campaigns, the app's
// own store, a roster and Player Access over them. Nothing here reaches GitHub, Cloudflare or Discord: each test gives
// the stand-ins it wants through `options`.

// Few rounds keep the tests quick; the app uses DEFAULT_ITERATIONS.
export const ROUNDS = 1000

// A token store whose "encryption" is plain, for tests.
export const plainKeyStore = (file: string) => new KeyStore(file, { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

export const rosterTeam = (id: string, name: string, active = true): RosterTeam => ({ id, name, notes: '', active, patch: '' })
export const rosterMember = (id: string, name: string, team: string | null, extra: Partial<RosterMember> = {}): RosterMember => ({
  id,
  name,
  team,
  notes: '',
  inGroup: true,
  discordName: '',
  discordId: '',
  picture: '',
  roles: [],
  pageNotes: '',
  ...extra
})

// Roster ids are 16 hex characters.
export const ALPHA = 'a000000000000001'
export const BRAVO = 'b000000000000002'
export const MILLER = '1000000000000001'
export const RUIZ = '2000000000000002'
export const DUNN = '3000000000000003'

export interface SiteHarness {
  dir: string
  campaigns: CampaignStore
  world: WorldStore
  maps: MapStore
  missions: MissionService
  store: SiteStore
  site: OpenBoardsService
  service: PlayerAccessService
  roster: Roster
  // Whether each campaign is open in Dev mode.
  gm: { on: boolean }
  webDir: string
  // A campaign with teams Alpha (1) and Bravo (2), Miller in Alpha and Ruiz in Bravo, linked to the roster, shown.
  campaign(name?: string, show?: boolean): string
  // The service again with other options (the same stores).
  remake(options?: Partial<PlayerAccessOptions>): PlayerAccessService
  done(): void
}

export function siteHarness(options: Partial<PlayerAccessOptions> = {}): SiteHarness {
  const dir = mkdtempSync(join(tmpdir(), 'rwbm-site-'))
  const campaigns = new CampaignStore(join(dir, 'campaigns'))
  const world = new WorldStore(campaigns)
  const maps = new MapStore(join(dir, 'maps'))
  const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
  const store = new SiteStore(join(dir, 'players.sqlite'))
  const gm = { on: true }
  const tokenStore = plainKeyStore(join(dir, 'github', 'token.bin'))
  const site = new OpenBoardsService(campaigns, store, () => gm.on, { tokenStore })
  const webDir = join(dir, 'web')
  mkdirSync(join(webDir, 'assets'), { recursive: true })
  writeFileSync(join(webDir, 'index.html'), '<title>Team Boards</title>')
  writeFileSync(join(webDir, 'assets', 'page.js'), 'console.log(1)')
  const roster: Roster = {
    teams: [rosterTeam(ALPHA, 'Alpha Squad'), rosterTeam(BRAVO, 'Bravo Squad')],
    members: [rosterMember(MILLER, 'Miller', ALPHA), rosterMember(RUIZ, 'Ruiz', BRAVO), rosterMember(DUNN, 'Dunn', null)]
  }
  const make = (more: Partial<PlayerAccessOptions> = {}) =>
    new PlayerAccessService(campaigns, maps, missions, site, store, () => gm.on, {
      webDir,
      tokenStore,
      iterations: ROUNDS,
      roster: () => roster,
      ...options,
      ...more
    })
  const harness: SiteHarness = {
    dir,
    campaigns,
    world,
    maps,
    missions,
    store,
    site,
    service: make(),
    roster,
    gm,
    webDir,
    campaign(name = 'Game Warden', show = true) {
      const id = campaigns.create({ name, profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
      const human = { actor: 'human' as const }
      world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, human)
      world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo Squad', status: 'active' } }, human)
      // Linked to the roster, as RosterService.link would leave them.
      world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active', member: MILLER } }, { actor: 'app' })
      world.apply(id, { op: 'create', table: 'person', values: { name: 'Ruiz', rank: 'PO3', team: 2, status: 'active', member: RUIZ } }, { actor: 'app' })
      if (show) site.setShown(id, true)
      return id
    },
    remake(more) {
      harness.service = make(more)
      return harness.service
    },
    done: () => rmSync(dir, { recursive: true, force: true })
  }
  return harness
}

// --- The inbox, run here over memory ----------------------------------------------------------------------------------

// Workers KV in memory.
export class MemoryKv implements InboxKv {
  readonly data = new Map<string, string>()
  async put(key: string, value: string) {
    this.data.set(key, value)
  }
  async get(key: string) {
    return this.data.get(key) ?? null
  }
  async list({ prefix = '', limit = 1000 }: { prefix?: string; limit?: number }) {
    const names = [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort()
    return { keys: names.slice(0, limit).map((name) => ({ name })), list_complete: names.length <= limit }
  }
  async delete(key: string) {
    this.data.delete(key)
  }
  // The reports waiting, without the Worker's own config.
  messages(): string[] {
    return [...this.data.keys()].filter((k) => k.startsWith('msg:'))
  }
}

// Just enough of Cloudflare's API to deploy the inbox.
export const simpleCloudflare = (): CfFetch => async (url, init = {}) => {
  const path = url.replace('https://api.cloudflare.com/client/v4', '')
  const reply = (result: unknown) => ({ status: 200, json: async () => ({ success: true, result, errors: [] }) })
  if (path.startsWith('/accounts?')) return reply([{ id: 'acc1', name: 'My account' }])
  if (path === '/accounts/acc1/workers/subdomain') return reply({ subdomain: 'mysub' })
  if (path.startsWith('/accounts/acc1/storage/kv/namespaces')) return init.method === 'POST' ? reply({ id: 'ns1', title: 'x' }) : reply([])
  return reply({})
}

export const CF_TOKEN = 'cf-token-0000000000000000000000000000'

export interface SendOptions {
  campaign?: string
  team?: number
  id?: string
  sentAt?: string
}

export interface InboxRig {
  h: SiteHarness
  gh: FakeGitHub
  kv: MemoryKv
  // The Worker's bindings, with the inbox key the app set it up with.
  env(): InboxEnv
  // Sets up publishing and the inbox, issues each member a code, publishes, and signs in as each the way the page
  // does: from the site's salt and rounds.
  ready(members: string[]): Promise<{ codes: Record<string, string>; keys: Record<string, SignInKeys> }>
  // A shown campaign's key on the site.
  key(campaignId: string): string
  // A campaign's boards as last published.
  boards(campaignId: string): TeamBoard[]
  // Signs a message as the page does (for the campaign and team given; by default the one campaign shown, and Alpha) and
  // posts it to the Worker's /submit. Answers the signed message and the Worker's status.
  send(keys: SignInKeys, kind: SubmissionKind, payload: unknown, options?: SendOptions): Promise<{ signed: Submission; status: number }>
  // Posts any body to /submit.
  submit(body: unknown): Promise<Response>
}

export function inboxRig(options: Partial<PlayerAccessOptions> = {}): InboxRig {
  const gh = new FakeGitHub()
  const kv = new MemoryKv()
  const h = siteHarness()
  const env = (): InboxEnv => ({ INBOX: kv, INBOX_KEY: h.site.setup().inbox?.key ?? '', ALLOW_ORIGIN: 'https://me.github.io' })
  h.remake({
    fetch: gh.fetch,
    cfTokenStore: plainKeyStore(join(h.dir, 'cloudflare', 'token.bin')),
    workerSource,
    cfFetch: simpleCloudflare(),
    // The inbox's address leads to the Worker itself.
    inboxFetch: async (url, init = {}) => {
      const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), env())
      return { status: response.status, json: () => response.json() }
    },
    ...options
  })
  const submit = async (body: unknown) => worker.fetch(new Request('https://rwbm-x.mysub.workers.dev/submit', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), env())
  const key = (campaignId: string) => {
    const shown = h.site.shown().find((c) => c.id === campaignId)
    if (!shown) throw new Error('not shown')
    return shown.key
  }
  const rig: InboxRig = {
    h,
    gh,
    kv,
    env,
    async ready(members) {
      h.service.setToken(gh.token)
      h.service.setRepo('me/team-boards')
      h.service.setCloudflareToken(CF_TOKEN)
      const up = await h.service.setupInbox()
      if (!up.ok) throw new Error(up.message)
      const codes: Record<string, string> = {}
      for (const member of members) {
        const issued = await h.service.issue(member)
        if (!issued.ok || !issued.code) throw new Error(issued.ok ? 'no code' : issued.message)
        codes[member] = issued.code
      }
      const published = await h.service.publish()
      if (!published.ok) throw new Error(published.message)
      const index = JSON.parse(gh.files()[INDEX_FILE]!) as SiteIndex
      const keys: Record<string, SignInKeys> = {}
      for (const member of members) keys[member] = await deriveKeys(codes[member]!, index.salt, index.iterations)
      return { codes, keys }
    },
    key,
    boards(campaignId) {
      const file = gh.files()[campaignFile(key(campaignId))]
      return file ? (JSON.parse(file) as CampaignFile).boards : []
    },
    async send(keys, kind, payload, more = {}) {
      const shown = h.site.shown()
      if (more.campaign === undefined && shown.length !== 1) throw new Error('Name the campaign: more than one is shown.')
      const campaign = more.campaign ?? shown[0]!.key
      const signed = await signSubmission(keys, { kind, campaign, team: more.team ?? 1, boardVersion: 1, sentAt: more.sentAt ?? '2026-11-24T10:00:00Z', payload, ...(more.id ? { id: more.id } : {}) })
      return { signed, status: (await submit(signed)).status }
    },
    submit
  }
  return rig
}
