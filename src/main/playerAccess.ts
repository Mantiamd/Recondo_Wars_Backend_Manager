import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { ipcMain } from 'electron'
import { announcement, ANNOUNCE_KINDS, boardMarks, campaignMarks, campaignPost, FROM_THE_BOARD, headlines, ORDER_ANCHOR } from '../shared/announce'
import { teamBoards, type BoardSources, type TeamBoard } from '../shared/board'
import { endingPage, type EndingPage } from '../shared/endingPage'
import { otherSideOpen, type OtherSidePage } from '../shared/otherSide'
import type { Personnel } from '../shared/personnel'
import type { CampaignProfile } from '../shared/profiles'
import { cleanElement, isMarkRef, isMarkTime, parseLiveRef } from '../shared/mapMark'
import { cleanDetail, cleanNewNote, cleanReply, cleanStrokes, cleanString, lineKey, LIMITS, stringKey } from '../shared/tocMap'
import { answeredQuestions, cleanAnswers, questionsFor, type DebriefQuestion } from '../shared/debrief'
import { missionTypesBuiltTo } from '../shared/briefing'
import { firstCycleOf } from '../shared/mission'
import { mergeDebriefs, type PlayerDebrief } from '../shared/debriefMerge'
import { campaignFile, DEFAULT_ITERATIONS, deriveKeys, INDEX_FILE, newCode, newSalt, otherSideFile, SITE_FORMAT, toBase64, verifySubmission, type CampaignFile, type OtherSideFile, type PlayerKeys, type SiteEntry, type SiteIndex, type Submission } from '../shared/boardCrypto'
import { isCampaignId } from '../shared/campaign'
import type { BoardsStatus, CloudflareStatus, CollectResult, DiscordResult, DiscordView, GitHubStatus, LastCollect, LastNotice, LastPublish, PlayerAccessPerson, PlayerAccessResult, PlayerAccessView, PlayerDebriefsView, PublishResult, ScheduleStatus, InvitesResult, HandOver } from '../shared/playerAccess'
import { inviteText } from '../shared/playerAccess'
import { cleanSpot, spotText } from '../shared/spotReport'
import { ackInbox, CloudflareWorkers, configureInbox, inboxAnswers, readInbox, settleLive, verifyCloudflareToken, type CfFetch, type InboxConfig, type InboxFetch } from './cloudflare'
import { connectionLines, worstOf, type CheckResult, type ConnectionChecks, type ConnectionsView } from '../shared/connections'
import { SETUP_LEVELS, setupSteps, type SetupLevel, type SetupView } from '../shared/playerSetup'
import { identifyOnce, sendDirect, type OpenSocket } from './discord'
import { mapLabel } from '../shared/maps'
import { cleanWebhook, commandsHealth, installUrl, isAppId, isBotToken, isPublicKey, postWebhook, registerCommands, webhookAlive, webhookHint, webhookPlace, type DiscordFetch } from './discord'
import { nameOf, type Change } from '../shared/world'
import type { KeyStore } from './ai/keyStore'
import { boardSources } from './board'
import { cleanRepo, GitHubPages, siteUrl, type Fetch, type SiteFile } from './github'
import type { MissionService } from './missionService'
import type { OpenBoardsService } from './openBoards'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import type { SiteStore } from './storage/siteStore'
import type { TaskScheduler } from './schedule'
import type { Roster } from '../shared/roster'
import { OtherSideStore } from './storage/otherSideStore'
import { TocMapStore } from './storage/tocMapStore'
import { WorldStore } from './storage/worldStore'
import { formatGameTime } from '../shared/mission'

// Player Access, the open boards (docs/OPEN_BOARDS_PROPOSAL.md): one site for every campaign shown on it, open to
// read; one inbox; one Discord channel; one code per roster member, needed only to write. It is the app's, not a
// campaign's. The site, inbox, channel and slash commands are the app's setup (OpenBoardsService, `site:setup`);
// everything else the service keeps is in the app's store (SiteStore, players.sqlite):
//   site:salt, site:iterations  the app's salt for every code and its PBKDF2 rounds, made once
//   site:codes          per roster member: the keys derived from their code (never the code) and when it was issued
//   site:version        how many times the site has been published
//   site:lastPublish    when the last Publish happened, where to, and whether it worked
//   site:auto           on / off: automatic Publish (on by default once a Publish has worked)
//   site:publishedPrint a fingerprint of what the last Publish put up, to tell when something has changed
//   site:roundFailed    why the last automatic round broke off, until one runs through
//   site:publishedIds   the campaigns it put up, so one whose file cannot be read later is known to be on the site
//   site:publishedAt    when a Publish last reached GitHub, for the inbox's /status
//   site:seen           ids of the messages already taken in, so a message sent twice counts once
//   site:lastCollect, site:lastBrought  the last collection, and the last that brought anything in
//   site:failing        messages the app failed on, by inbox key, and how often, so each is tried again but not for ever
//   site:announced      per board (campaign key and team) and per campaign (key and "campaign"), the keys of what the channel
//                       has been told about
//   site:lastAnnounce, site:receiptsSent, site:lastReceipts  the last Discord post, and what the inbox was last told
//   site:level, site:seenAt, site:connections  the setup wizard's level, the first sign-in to write, the last checks
//   site:liveRows       live marks taken in: the note, lines or string each became, for an erase sent while it was live
//   site:livePending, site:liveSettle  live marks: the inbox keys of map marks taken in and waiting for a Publish to
//                       carry them, and those to settle with the inbox, each with its site version, until it has them
// In each campaign's own setting table: site:show and site:key (OpenBoardsService), and players:debriefs, per
// mission (its first cycle), each player's debrief answers sent from the site.
//
// A code is shown once, when it is issued, and cannot be read back. Issuing again replaces it; revoking removes it,
// and the inbox is told at once, so it refuses the old one.

interface StoredCode {
  member: string
  keys: PlayerKeys
  issuedAt: string
}

const SALT = 'site:salt'
const ITERATIONS = 'site:iterations'
const CODES = 'site:codes'
const VERSION = 'site:version'
const LAST = 'site:lastPublish'
// The campaigns the last Publish put up, by their own ids, to know one that is on the site while its file cannot be read.
const PUBLISHED_IDS = 'site:publishedIds'
const AUTO = 'site:auto'
const PRINT = 'site:publishedPrint'
// Why the last automatic round broke off; gone once one runs through.
const ROUND_FAILED = 'site:roundFailed'
const PUBLISHED_AT = 'site:publishedAt'
const SEEN = 'site:seen'
// The inbox keys of map marks taken in since the last Publish: shown live on the site until a Publish carries them.
const LIVE_PENDING = 'site:livePending'
// Live marks to settle with the inbox, each with the site's version that carries it (or that stood when it was
// refused); kept until the inbox has them, so a call that fails is tried again at the next collect or Publish.
const LIVE_SETTLE = 'site:liveSettle'
// What each map mark taken in became (by its inbox key: the kind and the stored ids), so a player can erase one they
// saw live before it was published.
const LIVE_ROWS = 'site:liveRows'
const COLLECTED = 'site:lastCollect'
// Messages the app failed on, by inbox key, and how often: tried again at each check, and dropped after MOST_TRIES.
const FAILING = 'site:failing'
const BROUGHT = 'site:lastBrought'
const ANNOUNCED = 'site:announced'
const LAST_ANNOUNCE = 'site:lastAnnounce'
const RECEIPTS_SENT = 'site:receiptsSent'
const LAST_RECEIPTS = 'site:lastReceipts'
const LEVEL = 'site:level'
const SEEN_BOARD = 'site:seenAt'
const CONNECTIONS = 'site:connections'
const DEBRIEFS = 'players:debriefs'

// How often the outside checks of the Connections card run on their own.
export const CHECK_MINUTES = 60
// How often the inbox is collected while the app is open, and how many message ids are remembered against replays.
export const COLLECT_MINUTES = 5
const SEEN_KEPT = 2000
// An hour of checks: long enough for a file another program held to be let go of.
const MOST_TRIES = 12
// How long Home's Debrief waits for the inbox before going on without it.
const DEBRIEF_WAIT = 10_000
// GitHub Pages keeps each file for this long (max-age=600), so players may see the site before the last for up to
// this many minutes after a Publish.
export const CACHE_MINUTES = 10
// The least time between two automatic Publishes.
export const AUTO_GAP = 6

const parse = <T>(text: string | undefined, fallback: T): T => {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

// What became of one message from the inbox.
type Taken =
  | { outcome: 'taken' | 'held'; kind: 'report' | 'mark' | 'erased' | 'debrief'; from: string }
  // finished: for a campaign that has ended, which takes nothing more in.
  | { outcome: 'dropped' | 'opened' | 'finished' }
  // The app itself failed on it: it stays in the inbox and is tried again.
  // for as long as the inbox holds it when `keep`, else not for ever.
  | { failed: string; keep?: true }

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

// Every file under a folder, as published paths with forward slashes.
function filesUnder(dir: string): SiteFile[] {
  const out: SiteFile[] = []
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const full = join(at, name)
      if (statSync(full).isDirectory()) walk(full)
      else out.push({ path: relative(dir, full).split(sep).join('/'), bytes: new Uint8Array(readFileSync(full)) })
    }
  }
  walk(dir)
  return out
}

// A shown campaign's boards as a Publish builds them.
interface BuiltCampaign {
  id: string
  key: string
  entry: SiteEntry
  boards: TeamBoard[]
  // Once it has ended: when, and its ending page. And the enemy's side, only while it is released for the site.
  ended?: string
  ending?: EndingPage
  otherSide?: OtherSidePage
  // What its profile calls those two pages.
  summaries: CampaignProfile['summaries']
}

// A campaign's own news in site:announced, beside its boards'.
const CAMPAIGN_NEWS = 'campaign'

// Who sent a message: the roster member, and who they are in the campaign it was sent to.
interface Sender {
  member: string
  // Their person in that campaign, when linked; 0 when not.
  person: number
  name: string
  teamName?: string
}

export interface PlayerAccessOptions {
  // The built players' page (out/web). Publishing refuses while it is not there.
  webDir: string
  // The GitHub token's encrypted store.
  tokenStore: KeyStore
  fetch?: Fetch
  iterations?: number
  // The Cloudflare token's encrypted store, the Worker's source, and the ways to reach Cloudflare and the inbox.
  cfTokenStore?: KeyStore
  workerSource?: string
  cfFetch?: CfFetch
  inboxFetch?: InboxFetch
  discordFetch?: DiscordFetch
  // The Discord bot token's encrypted store: the slash commands and the invites.
  discordBotStore?: KeyStore
  // The roster: who may hold a code, and each player's Discord account (docs/ROSTER_PROPOSAL.md section 5).
  roster?: () => Roster
  // Each campaign team's patch from the roster, by the campaign's team id.
  patches?: (campaignId: string) => Record<number, string>
  // The players' pages and The Wall (docs/PLAYER_PAGES_PROPOSAL.md), and each paired Discord account's /me line.
  personnel?: (campaignId: string) => Personnel | undefined
  meLines?: () => Record<string, string>
  // Whether the bot has connected to Discord's gateway once, which Discord asks before it may send messages.
  gatewayMark?: { done(): boolean; mark(): void }
  openSocket?: OpenSocket
  // The Windows scheduled task (src/main/schedule.ts). Left out by the e2e runner and the tests.
  scheduler?: Pick<TaskScheduler, 'isOn' | 'set' | 'commandLine' | 'details'>
  // Turns a player's report into a proposal and applies it, or holds it (AiService.takePlayerReport).
  reports?: { take(campaignId: string, change: Change, summary: string, reason: string, now: Date): { outcome: 'applied' | 'held' | 'setAside'; message?: string } | undefined }
}

const NO_STORE = 'Player Access is not available here.'

export class PlayerAccessService {
  private readonly world: WorldStore
  private readonly toc: TocMapStore
  private readonly pages: OtherSideStore
  private readonly iterations: number

  constructor(
    private readonly campaigns: CampaignStore,
    private readonly maps: Pick<MapStore, 'get'>,
    private readonly missions: Pick<MissionService, 'operations' | 'playerObjective' | 'outcome' | 'finishedOperations'> & Partial<Pick<MissionService, 'leadPeople'>>,
    // The app's setup and which campaigns are shown.
    private readonly site: OpenBoardsService,
    // The app's store; none in the e2e runner and the agent entry, which then have no Player Access.
    private readonly store: SiteStore | undefined,
    private readonly options: PlayerAccessOptions
  ) {
    this.world = new WorldStore(campaigns)
    this.toc = new TocMapStore(campaigns)
    this.pages = new OtherSideStore(campaigns)
    this.iterations = options.iterations ?? DEFAULT_ITERATIONS
  }

  private get(key: string): string | undefined {
    return this.store?.get(key)
  }
  private put(key: string, value: string): void {
    this.store?.put(key, value)
  }

  // What a campaign's boards are built from, with each team's patch and the players' pages from the roster.
  private sources(id: string) {
    const sources = boardSources(this.campaigns, this.maps, this.missions, id)
    if (!sources) return sources
    const patches = this.options.patches?.(id)
    const personnel = this.options.personnel?.(id)
    return { ...sources, ...(patches && Object.keys(patches).length > 0 ? { patches } : {}), ...(personnel ? { personnel } : {}) }
  }

  private codes(): StoredCode[] {
    return parse<StoredCode[]>(this.get(CODES), []).filter((c) => typeof c.member === 'string')
  }

  // The app's salt and rounds, made the first time they are needed.
  private secret(): { salt: string; iterations: number } {
    let salt = this.get(SALT)
    let iterations = Number(this.get(ITERATIONS))
    if (!salt || !Number.isInteger(iterations) || iterations <= 0) {
      salt = newSalt()
      iterations = this.iterations
      this.put(SALT, salt)
      this.put(ITERATIONS, String(iterations))
    }
    return { salt, iterations }
  }

  private siteId(): string {
    const setup = this.site.setup()
    if (setup.siteId) return setup.siteId
    const id = toBase64(globalThis.crypto.getRandomValues(new Uint8Array(12))).replace(/[+/=]/g, '')
    this.site.saveSetup({ siteId: id })
    return id
  }

  private roster(): Roster {
    return this.options.roster?.() ?? { teams: [], members: [] }
  }

  // Every roster member in the group, with whether they hold a code.
  private people(): PlayerAccessPerson[] {
    const roster = this.roster()
    const codes = this.codes()
    return roster.members
      .filter((m) => m.inGroup)
      .map((m) => {
        const team = m.team ? roster.teams.find((t) => t.id === m.team) : undefined
        const code = codes.find((c) => c.member === m.id)
        return {
          id: m.id,
          name: m.name,
          ...(team ? { team: team.id, teamName: team.name } : {}),
          plays: team?.active === true,
          ...(code ? { issuedAt: code.issuedAt } : {}),
          discord: m.discordId !== ''
        }
      })
  }

  view(): PlayerAccessView {
    const setup = this.site.setup()
    const site = this.site.view()
    const last = <T>(key: string): T | undefined => parse<T | undefined>(this.get(key), undefined)
    return {
      people: this.people(),
      campaigns: site.campaigns,
      sources: site.sources,
      ...(setup.copiedFrom ? { copiedFrom: setup.copiedFrom } : {}),
      version: Number(this.get(VERSION) ?? 0),
      ...(setup.repo ? { repo: setup.repo, url: siteUrl(setup.repo) } : {}),
      ...(last<LastPublish>(LAST) ? { lastPublish: last<LastPublish>(LAST)! } : {}),
      ...(setup.inbox ? { inbox: setup.inbox.url } : {}),
      ...(last<LastCollect>(COLLECTED) ? { lastCollect: last<LastCollect>(COLLECTED)! } : {}),
      ...(last<LastCollect>(BROUGHT) ? { lastBrought: last<LastCollect>(BROUGHT)! } : {}),
      discord: this.discordView()
    }
  }

  // --- Codes (proposal section 6) ------------------------------------------------------------------------------------

  // Issues a new code to a roster member, replacing any they had. The code is in the result and nowhere else.
  async issue(member: unknown, now = new Date()): Promise<PlayerAccessResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    const who = this.people().find((p) => p.id === member)
    if (!who) return { ok: false, message: 'That player is not on the roster.' }
    const { salt, iterations } = this.secret()
    const code = newCode()
    const keys = await deriveKeys(code, salt, iterations)
    this.put(CODES, JSON.stringify([...this.codes().filter((c) => c.member !== who.id), { member: who.id, keys, issuedAt: now.toISOString() }]))
    await this.sendReceipts(now)
    return { ok: true, view: this.view(), code }
  }

  async revoke(member: unknown): Promise<PlayerAccessResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    this.put(CODES, JSON.stringify(this.codes().filter((c) => c.member !== member)))
    await this.sendReceipts()
    return { ok: true, view: this.view() }
  }

  // --- GitHub ------------------------------------------------------------------------------------------------------

  github(): GitHubStatus {
    const store = this.options.tokenStore
    const token = store.load()
    return { hasToken: token !== undefined, ...(token ? { hint: `…${token.slice(-4)}` } : {}), encryptionAvailable: store.encryptionAvailable() }
  }

  setToken(token: unknown): { ok: true; github: GitHubStatus } | { ok: false; message: string } {
    if (token === null) {
      this.options.tokenStore.remove()
      return { ok: true, github: this.github() }
    }
    if (typeof token !== 'string' || !/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token.trim())) return { ok: false, message: 'That does not look like a GitHub token. A fine-grained token starts with github_pat_.' }
    try {
      this.options.tokenStore.save(token.trim())
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'The token could not be saved.' }
    }
    return { ok: true, github: this.github() }
  }

  setRepo(repo: unknown): PlayerAccessResult {
    if (!this.store) return { ok: false, message: NO_STORE }
    const clean = cleanRepo(repo)
    if (!clean) return { ok: false, message: 'Give the repository as owner/name, for example myname/team-boards.' }
    this.site.saveSetup({ repo: clean })
    return { ok: true, view: this.view() }
  }

  private ready(): { repo: string; pages: GitHubPages; siteId: string } | { message: string } {
    if (!this.store) return { message: NO_STORE }
    const repo = this.site.setup().repo
    if (!repo) return { message: 'Name the GitHub repository first.' }
    const token = this.options.tokenStore.load()
    if (!token) return { message: 'Paste a GitHub token first.' }
    return { repo, pages: new GitHubPages(token, this.options.fetch), siteId: this.siteId() }
  }

  // Reads only: the repository, the token's right to write, and whose gh-pages is there.
  async checkRepo(): Promise<PublishResult> {
    const ready = this.ready()
    if ('message' in ready) return { ok: false, message: ready.message }
    const check = await ready.pages.check(ready.repo, ready.siteId)
    if (!check.ok) return check
    const where = !check.hasBranch ? 'Nothing is published there yet.' : check.ours ? 'The team boards are there.' : 'Its gh-pages branch holds something else, which a Publish would replace.'
    return { ok: true, message: `The token can write to ${ready.repo}. ${where}`, view: this.view() }
  }

  // --- The site ----------------------------------------------------------------------------------------------------

  // Every shown campaign's boards, as a Publish would make them with this stamp.
  private built(version: number, publishedAt: string): BuiltCampaign[] {
    const inbox = this.site.setup().inbox?.url
    return this.site.shown().flatMap(({ id, key, name, single }) => {
      let sources: ReturnType<PlayerAccessService['sources']>
      let boards: TeamBoard[]
      let over: Pick<BuiltCampaign, 'ended' | 'ending' | 'otherSide'>
      try {
        sources = this.sources(id)
        if (!sources) return []
        boards = teamBoards(sources, { version, publishedAt, site: key, ...(inbox ? { inbox } : {}) })
        over = this.over(id, sources)
      } catch (error) {
        // Never published without it: the campaign would vanish from the site.
        throw new Error(`the boards of ${name} could not be made (${reasonOf(error)})`)
      }
      const { summaries } = sources.profile
      const entry: SiteEntry = {
        key,
        name,
        profile: sources.profile.label,
        single,
        maps: sources.campaign.maps.map((m) => mapLabel(m)),
        gameTimeText: formatGameTime(sources.campaign.gameTime),
        teams: boards.map((b) => ({ id: b.team.id, name: b.team.name, ...(b.team.patch ? { patch: b.team.patch } : {}) })),
        ...(over.ending ? { finished: over.ending.lastDate, tabs: { ended: summaries.ended, ...(over.otherSide ? { otherSide: summaries.otherSide } : {}) } } : {}),
        ...(over.otherSide ? { otherSide: true as const } : {})
      }
      return [{ id, key, entry, boards, ...over, summaries }]
    })
  }

  // What a finished campaign has besides its boards. The enemy's side is on the site only when otherSideOpen says that this
  // release, at this end, covers the site; what goes there is the frozen copy the game master released.
  private over(id: string, sources: BoardSources): Pick<BuiltCampaign, 'ended' | 'ending' | 'otherSide'> {
    const { ended } = sources.campaign
    const outcome = ended && this.missions.outcome(id)
    if (!ended || !outcome) return {}
    const kept = this.pages.released(id)
    return {
      ended: ended.at,
      ending: endingPage(sources, this.missions.finishedOperations(id), outcome.players),
      ...(kept && otherSideOpen(ended, kept.release, 'site') ? { otherSide: kept.page } : {})
    }
  }

  private siteFiles(built: BuiltCampaign[], version: number, publishedAt: string): Record<string, string> {
    const { salt, iterations } = this.secret()
    const inbox = this.site.setup().inbox?.url
    const index: SiteIndex = { format: SITE_FORMAT, version, publishedAt, salt, iterations, ...(inbox ? { inbox } : {}), campaigns: built.map((b) => b.entry) }
    const files: Record<string, string> = { [INDEX_FILE]: JSON.stringify(index) }
    for (const b of built) {
      files[campaignFile(b.key)] = JSON.stringify({ format: SITE_FORMAT, key: b.key, boards: b.boards, ...(b.ending ? { ending: b.ending } : {}) } satisfies CampaignFile)
      // A Publish replaces the whole site, so a page taken back is gone with it.
      if (b.otherSide) files[otherSideFile(b.key)] = JSON.stringify({ format: SITE_FORMAT, key: b.key, page: b.otherSide, maps: b.ending?.maps.map((m) => ({ worldName: m.worldName, label: m.label })) ?? [] } satisfies OtherSideFile)
    }
    return files
  }

  private webPrint: string | undefined

  // A fingerprint of what a Publish would put up, leaving out what changes every time (the version and the time):
  // every shown campaign's boards as built with a fixed stamp, its ending and its other side, the inbox, and the page's own files. Two equal
  // fingerprints mean nothing a player could see has changed.
  private fingerprint(): string {
    const hash = createHash('sha256')
    hash.update(JSON.stringify(this.built(0, '').map((b) => [b.entry, b.boards, b.ending, b.otherSide])))
    hash.update(this.site.setup().inbox?.url ?? '')
    if (this.webPrint === undefined && existsSync(this.options.webDir)) {
      const web = createHash('sha256')
      for (const f of filesUnder(this.options.webDir).sort((a, b) => a.path.localeCompare(b.path))) web.update(f.path).update(f.bytes)
      this.webPrint = web.digest('hex')
    }
    hash.update(this.webPrint ?? '')
    return hash.digest('hex')
  }

  // Automatic Publish is on unless the Game Master turned it off, and only once a Publish has worked.
  private autoOn(): boolean {
    const set = this.get(AUTO)
    return set === 'on' || (set === undefined && Number(this.get(VERSION) ?? 0) > 0)
  }

  // The site's state; for a campaign, also whether it is shown.
  status(campaignId?: unknown): BoardsStatus {
    const view = this.view()
    const configured = view.repo !== undefined && this.options.tokenStore.has()
    const published = this.get(PRINT)
    let print: string | undefined
    let stuck: string | undefined
    try {
      if (view.version > 0) print = this.fingerprint()
      stuck = this.unreadableShown() ? 'a campaign on the site has a save file that cannot be read (see the campaign list).' : this.get(ROUND_FAILED)
    } catch (error) {
      stuck = `${reasonOf(error)}.`
    }
    return {
      configured,
      ...(isCampaignId(campaignId) ? { shown: this.site.isShown(campaignId) } : {}),
      auto: this.autoOn(),
      version: view.version,
      ...(view.url ? { url: view.url } : {}),
      ...(view.lastPublish ? { lastPublish: view.lastPublish } : {}),
      upToDate: view.version > 0 && published !== undefined && published === print,
      ...(stuck ? { stuck } : {})
    }
  }

  setAuto(on: unknown): { ok: true; status: BoardsStatus } | { ok: false; message: string } {
    if (!this.store) return { ok: false, message: NO_STORE }
    this.put(AUTO, on === true ? 'on' : 'off')
    return { ok: true, status: this.status() }
  }

  // Builds every shown campaign's boards and replaces the repository's gh-pages branch with the page and the boards.
  // `overwrite` is the Game Master's yes to writing over a gh-pages branch the app did not make.
  async publish(overwrite = false, now = new Date()): Promise<PublishResult> {
    return this.send({ asGm: true, overwrite, now })
  }

  private async send({ asGm, overwrite, now }: { asGm: boolean; overwrite: boolean; now: Date }): Promise<PublishResult> {
    const ready = this.ready()
    if ('message' in ready) return { ok: false, message: ready.message }
    const { repo, pages, siteId } = ready
    if (!existsSync(join(this.options.webDir, 'index.html'))) return { ok: false, message: 'The players’ page has not been built. Run npm run build:web, or restart with npm run dev.' }
    const version = Number(this.get(VERSION) ?? 0) + 1
    const publishedAt = now.toISOString()
    let print: string
    let built: BuiltCampaign[]
    try {
      print = this.fingerprint()
      built = this.built(version, publishedAt)
    } catch (error) {
      return { ok: false, message: `Nothing was published: ${reasonOf(error)}.` }
    }
    // The map marks this Publish carries; one taken in while it is on its way to GitHub waits for the next.
    const carried = parse<string[]>(this.get(LIVE_PENDING), [])
    const files: SiteFile[] = [
      ...filesUnder(this.options.webDir),
      ...Object.entries(this.siteFiles(built, version, publishedAt)).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) })),
      { path: '.nojekyll', bytes: new Uint8Array() }
    ]
    const result = await pages.publish(repo, siteId, files, overwrite)
    const record = (ok: boolean, message: string) => {
      // The version counts only a Publish that reached GitHub.
      if (ok) {
        this.put(VERSION, String(version))
        this.put(PUBLISHED_AT, publishedAt)
        this.put(PRINT, print)
        this.put(PUBLISHED_IDS, JSON.stringify(built.map((b) => b.id)))
      }
      this.put(LAST, JSON.stringify({ at: publishedAt, ok, message, repo, ...(ok ? { version } : {}), ...(asGm ? {} : { automatic: true }) }))
    }
    if (!result.ok) {
      if (!result.overwrite || !asGm) record(false, result.message)
      return { ok: false, message: result.message, ...(result.overwrite ? { overwrite: true } : {}) }
    }
    const announced = await this.announce(built, siteUrl(repo), now)
    const open = built.filter((b) => b.otherSide).map((b) => b.entry.name)
    const boards = built.reduce((n, b) => n + b.boards.length, 0)
    const message = `Published version ${version}: ${built.length} ${built.length === 1 ? 'campaign' : 'campaigns'}, ${boards} ${boards === 1 ? 'board' : 'boards'}, ${result.uploaded} of ${result.files} files sent. Players see it within about ${CACHE_MINUTES} minutes, as GitHub keeps each file that long.${open.length > 0 ? ` Open to anyone on the site: the enemy’s side of ${open.join(', ')}.` : ''}${announced ? ` ${announced}` : ''}`
    record(true, message)
    // The map marks taken in before this Publish went out in it: the site no longer needs them live.
    this.queueSettle(carried, version)
    this.put(LIVE_PENDING, JSON.stringify(parse<string[]>(this.get(LIVE_PENDING), []).filter((k) => !carried.includes(k))))
    await this.settleQueued()
    // The inbox answers /status with when the site was last published.
    await this.sendReceipts(now)
    return { ok: true, message, view: this.view() }
  }

  // --- The inbox (proposal section 7) -------------------------------------------------------------------------------

  cloudflare(): CloudflareStatus {
    const token = this.options.cfTokenStore?.load()
    return { hasToken: token !== undefined, ...(token ? { hint: `…${token.slice(-4)}` } : {}) }
  }

  setCloudflareToken(token: unknown): { ok: true; cloudflare: CloudflareStatus } | { ok: false; message: string } {
    const store = this.options.cfTokenStore
    if (!store) return { ok: false, message: 'Not available here.' }
    if (token === null) {
      store.remove()
      return { ok: true, cloudflare: this.cloudflare() }
    }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{30,}$/.test(token.trim())) return { ok: false, message: 'That does not look like a Cloudflare API token.' }
    try {
      store.save(token.trim())
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'The token could not be saved.' }
    }
    return { ok: true, cloudflare: this.cloudflare() }
  }

  // Deploys (or updates) the inbox Worker. The site carries its address from the next Publish.
  async setupInbox(): Promise<PublishResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    const view = this.view()
    if (!view.url) return { ok: false, message: 'Set up publishing to GitHub first: the inbox takes reports only from your boards’ site.' }
    const token = this.options.cfTokenStore?.load()
    if (!token || !this.options.workerSource) return { ok: false, message: 'Paste a Cloudflare token first.' }
    const existing = this.site.setup().inbox
    const script = existing?.script ?? `rwbm-${this.siteId().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}`
    const key = existing?.key ?? toBase64(globalThis.crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, '')
    const origin = new URL(view.url).origin
    const deployed = await new CloudflareWorkers(token, this.options.cfFetch).deploy({ script, source: this.options.workerSource, origin, key, ...(existing ? { existing } : {}) })
    if (!deployed.ok) return deployed
    this.site.saveSetup({ inbox: deployed.inbox })
    this.store.remove(RECEIPTS_SENT)
    await this.sendReceipts()
    return { ok: true, message: `The inbox is up at ${deployed.inbox.url} (Cloudflare account ${deployed.accountName}). Publish, and players can send spot reports from the site.`, view: this.view() }
  }

  // Live marks to settle (LIVE_SETTLE), and the call that hands them to the inbox, one call per version.
  private queueSettle(keys: string[], version: number): void {
    if (keys.length === 0) return
    const queued = parse<{ key: string; version: number }[]>(this.get(LIVE_SETTLE), [])
    this.put(LIVE_SETTLE, JSON.stringify([...queued, ...keys.map((key) => ({ key, version }))].slice(-SEEN_KEPT)))
  }

  private async settleQueued(): Promise<void> {
    const inbox = this.site.setup().inbox
    const queued = parse<{ key: string; version: number }[]>(this.get(LIVE_SETTLE), [])
    if (!inbox || queued.length === 0) return
    const done = new Set<string>()
    for (const version of [...new Set(queued.map((q) => q.version))]) {
      const keys = queued.filter((q) => q.version === version).map((q) => q.key)
      if (await settleLive(inbox, keys, version, this.options.inboxFetch)) for (const k of keys) done.add(k)
    }
    // Read again: a collect may have queued more meanwhile.
    this.put(LIVE_SETTLE, JSON.stringify(parse<{ key: string; version: number }[]>(this.get(LIVE_SETTLE), []).filter((q) => !done.has(q.key))))
  }

  // Who holds a code: the roster member, and who they are in a campaign.
  private sender(member: string, campaignId: string): Sender | undefined {
    const roster = this.roster()
    const m = roster.members.find((x) => x.id === member)
    if (!m) return undefined
    const state = this.world.state(campaignId)
    const person = state?.person.find((p) => p.values.member === member)
    const team = person && typeof person.values.team === 'number' ? state!.team.find((t) => t.id === person.values.team) : undefined
    const rosterTeam = m.team ? roster.teams.find((t) => t.id === m.team)?.name : undefined
    const teamName = team ? nameOf('team', team.values) : rosterTeam
    return {
      member,
      person: person?.id ?? 0,
      name: person ? [person.values.rank, nameOf('person', person.values)].filter(Boolean).join(' ') : m.name,
      ...(teamName ? { teamName } : {})
    }
  }

  // Takes in what players sent: each message signed by a code that is still issued, for a campaign still shown, is
  // taken into that campaign: a spot report becomes a proposal, applied on its own or held for the Game Master
  // (Player reports, autonomy.ts); a map mark goes on the Operations Map; a debrief waits on Home's Debrief. Unsigned,
  // wrongly signed, revoked, repeated or malformed messages, and any for a campaign not shown, are dropped.
  // Everything read is then deleted from the inbox, save a message the app failed on: that stays for the next check.
  // One collection at a time: asked again meanwhile (Check Inbox during the automatic one), it answers with the one
  // under way, so nothing is taken in twice.
  collect(now = new Date()): Promise<CollectResult> {
    this.collecting ??= this.collectOnce(now)
      .catch((error: unknown): CollectResult => {
        const message = `The inbox could not be taken in: ${reasonOf(error)}`
        try {
          this.put(COLLECTED, JSON.stringify({ at: now.toISOString(), ok: false, message, taken: 0, held: 0, dropped: 0 }))
        } catch {
          // The app's own store is what failed: the answer still says so.
        }
        return { ok: false, message }
      })
      .finally(() => {
        this.collecting = undefined
      })
    return this.collecting
  }

  // The last look in the inbox before a campaign is ended (EndingService): undefined when all of it is in, or there is
  // no inbox to look in, else why not.
  async collectBeforeEnding(campaignId: string): Promise<string | undefined> {
    if (!this.store || !this.site.isShown(campaignId) || !this.site.setup().inbox) return undefined
    const result = await this.collect()
    return result.ok ? undefined : result.message
  }

  private async collectOnce(now: Date): Promise<CollectResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    const inbox = this.site.setup().inbox
    if (!inbox) return { ok: false, message: 'Set up the inbox first.' }
    const counts = { taken: 0, held: 0, dropped: 0 }
    let finished = 0
    const kinds = { report: 0, mark: 0, erased: 0, debrief: 0 }
    const senders = new Map<string, typeof kinds>()
    // Messages the app failed on in this run, by inbox key, and why.
    const failed = new Map<string, string>()
    let emptied = true
    for (let round = 0; round < 5; round++) {
      const read = await readInbox(inbox, this.options.inboxFetch)
      if (!read.ok) {
        this.put(COLLECTED, JSON.stringify({ at: now.toISOString(), ok: false, message: read.message, ...counts }))
        return { ok: false, message: read.message }
      }
      const waiting = read.messages.filter((m) => !failed.has(m.key))
      const done: string[] = []
      for (const message of waiting) {
        const { id, result } = await this.takeMessage(message, now)
        if ('failed' in result) {
          const tries = this.failedBefore(message.key) + 1
          if (tries < MOST_TRIES || result.keep) {
            failed.set(message.key, result.failed)
            this.keepFailing(message.key, tries)
            continue
          }
        }
        this.keepFailing(message.key, 0)
        // Remembered as soon as it is in, so a failure further on never has it taken in again.
        if (id !== undefined) this.put(SEEN, JSON.stringify([...new Set([...parse<string[]>(this.get(SEEN), []), id])].slice(-SEEN_KEPT)))
        done.push(message.key)
        if ('failed' in result || result.outcome === 'dropped') counts.dropped++
        else if (result.outcome === 'finished') finished++
        else if ('kind' in result) {
          counts[result.outcome]++
          if (result.outcome === 'taken') kinds[result.kind]++
          const c = senders.get(result.from) ?? { report: 0, mark: 0, erased: 0, debrief: 0 }
          c[result.kind]++
          senders.set(result.from, c)
        }
      }
      // Map marks taken in wait live on the site until the next Publish carries them, one read again because the inbox
      // could not be emptied included; everything else read is settled at once against the site as it stands, so a
      // refused mark leaves the site at once.
      const pending = new Set(parse<string[]>(this.get(LIVE_PENDING), []))
      this.queueSettle(done.filter((k) => !pending.has(k)), Number(this.get(VERSION) ?? 0))
      await this.settleQueued()
      emptied = await ackInbox(inbox, done, this.options.inboxFetch)
      // With nothing taken off the inbox, the next read would only find the same again.
      if (!read.more || !emptied || done.length === 0) break
    }
    const total = counts.taken + counts.held + counts.dropped + finished
    const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
    const parts = [
      kinds.report > 0 || (kinds.mark === 0 && kinds.erased === 0 && kinds.debrief === 0 && counts.held === 0) ? `${plural(kinds.report, 'report')} taken in` : '',
      kinds.mark > 0 ? `${plural(kinds.mark, 'mark')} put on the Operations Map` : '',
      kinds.erased > 0 ? `${kinds.erased} erased from the Operations Map` : '',
      kinds.debrief > 0 ? `${plural(kinds.debrief, 'debrief')} for the mission’s debrief` : '',
      counts.held > 0 ? `${counts.held} waiting under Approvals` : '',
      counts.dropped > 0 ? `${counts.dropped} dropped (unsigned, repeated, for a campaign not shown, or not readable)` : '',
      finished > 0 ? `${finished} for a finished campaign, not taken in` : ''
    ].filter(Boolean)
    const from = [...senders]
      .map(([name, c]) => `${name} (${[c.report ? plural(c.report, 'report') : '', c.mark ? plural(c.mark, 'mark') : '', c.erased ? `${c.erased} erased` : '', c.debrief ? plural(c.debrief, 'debrief') : ''].filter(Boolean).join(', ')})`)
      .join(', ')
    const wrong = [
      failed.size > 0 ? `${plural(failed.size, 'message')} could not be taken in and will be tried again at the next check: ${[...new Set(failed.values())].join('; ').slice(0, 300)}` : '',
      emptied ? '' : 'The inbox could not be emptied afterwards. What was taken in is remembered and will not be taken in twice.'
    ].filter(Boolean)
    const found = total === 0 ? (failed.size > 0 ? '' : 'Nothing new in the inbox.') : `${parts.join(', ')}.${from ? ` From ${from}.` : ''}`
    const message = [found, ...wrong].filter(Boolean).join(' ')
    const ok = wrong.length === 0
    const record = JSON.stringify({ at: now.toISOString(), ok, message, ...counts })
    this.put(COLLECTED, record)
    if (total > 0) this.put(BROUGHT, record)
    return ok ? { ok, message, ...counts } : { ok, message }
  }

  // A campaign on the site whose file cannot be read just now (held by another program, damaged): it is still shown, so
  // the site is not published without it on its own, and what players send stays in the inbox.
  private unreadableShown(): boolean {
    const unreadable = this.campaigns.unreadable()
    if (unreadable.length === 0) return false
    const published = parse<string[]>(this.get(PUBLISHED_IDS), [])
    return unreadable.some((u) => published.includes(u.id))
  }

  // How often a message has failed before, by its inbox key; kept so that one the app can never take in is dropped in
  // the end rather than tried for as long as the inbox holds it.
  private failedBefore(key: string): number {
    return new Map(parse<[string, number][]>(this.get(FAILING), [])).get(key) ?? 0
  }

  private keepFailing(key: string, tries: number): void {
    const failing = new Map(parse<[string, number][]>(this.get(FAILING), []))
    if (tries === 0 && !failing.has(key)) return
    failing.delete(key)
    if (tries > 0) failing.set(key, tries)
    this.put(FAILING, JSON.stringify([...failing].slice(-SEEN_KEPT)))
  }

  // One message from the inbox, checked and taken into its campaign whole or not at all. Answers with its own id, once
  // its signature is known to be good, and what became of it.
  private async takeMessage(message: { key: string; text: string }, now: Date): Promise<{ id?: string; result: Taken }> {
    const dropped: Taken = { outcome: 'dropped' }
    let raw: unknown
    try {
      raw = JSON.parse(message.text)
    } catch {
      return { result: dropped }
    }
    try {
      const lookup = (raw as { lookup?: unknown } | null)?.lookup
      const code = this.codes().find((c) => c.keys.lookup === lookup)
      const signed = code ? await verifySubmission(code.keys.signKey, raw) : undefined
      if (!code || !signed || parse<string[]>(this.get(SEEN), []).includes(signed.id)) return { result: dropped }
      const campaign = this.site.shown().find((c) => c.key === signed.campaign)
      const sender = this.sender(code.member, campaign?.id ?? '')
      // Signed in to write: kept once for the setup wizard, and not counted as anything taken in.
      if (signed.kind === 'opened') {
        if (sender && !this.get(SEEN_BOARD)) this.put(SEEN_BOARD, JSON.stringify({ at: now.toISOString(), by: sender.name }))
        return { id: signed.id, result: { outcome: 'opened' } }
      }
      if (!campaign && this.unreadableShown()) return { result: { failed: 'a campaign on the site has a save file that cannot be read (see the campaign list)', keep: true } }
      if (!campaign || !sender) return { id: signed.id, result: dropped }
      if (this.campaigns.get(campaign.id)?.ended) return { id: signed.id, result: { outcome: 'finished' } }
      return { id: signed.id, result: this.campaigns.atomic(campaign.id, () => this.takeSigned(campaign.id, message.key, signed, sender, now)) }
    } catch (error) {
      return { result: { failed: reasonOf(error) } }
    }
  }

  private takeSigned(id: string, key: string, signed: Submission, sender: Sender, now: Date): Taken {
    const from = sender.name
    if (signed.kind === 'debrief')
      return this.takeDebrief(id, signed.payload, sender, signed.team, signed.sentAt, now) === undefined ? { outcome: 'taken', kind: 'debrief', from } : { outcome: 'dropped' }
    if (signed.kind === 'map') {
      if (this.takeMark(id, key, signed.payload, sender, signed.team, now) !== undefined) return { outcome: 'dropped' }
      this.put(LIVE_PENDING, JSON.stringify([...new Set([...parse<string[]>(this.get(LIVE_PENDING), []), key])].slice(-SEEN_KEPT)))
      return { outcome: 'taken', kind: (signed.payload as { op?: unknown } | null)?.op === 'erase' ? 'erased' : 'mark', from }
    }
    const spot = cleanSpot(signed.payload, this.campaigns.get(id)?.maps ?? [])
    if ('problem' in spot) return { outcome: 'dropped' }
    const who = `${sender.name}${sender.teamName ? ` (${sender.teamName})` : ''}`
    const text = spotText(spot.value)
    const grid = spot.value.grid
    const change: Change = {
      op: 'create',
      table: 'knowledge',
      values: {
        side: 'blufor',
        belief: text,
        status: 'reported',
        source: `${who}, ${FROM_THE_BOARD}`,
        ...(grid ? { grid, ...(spot.value.map ? { map: spot.value.map } : {}) } : {})
      }
    }
    const outcome = this.options.reports?.take(id, change, `Spot report from ${who}: ${text.slice(0, 120)}`, `Spot report from ${who}, sent from the team boards ${signed.sentAt}.`, now)?.outcome
    if (outcome === 'applied') return { outcome: 'taken', kind: 'report', from }
    return outcome === 'held' ? { outcome: 'held', kind: 'report', from } : { outcome: 'dropped' }
  }

  // The board a message was sent from: an active team's, built as the site shows it.
  private boardOf(id: string, team: number): TeamBoard | undefined {
    const sources = this.sources(id)
    return sources ? teamBoards(sources, { version: 0, publishedAt: '' }).find((b) => b.team.id === team) : undefined
  }

  // A mark a player sent for the Operations Map (mapMark.ts), checked by the TOC Map's own rules and stored as the TOC
  // Map stores what is pinned or drawn there, signed with the player's name. Lines go only on an overlay the board
  // they were drawn on shows (the standing one, or one of that team's missions still under way). An erase takes down
  // a player's note, line or string (never the TOC's), named by its stored id or, for one still live on the site, by
  // the inbox key it came in under (LIVE_ROWS). `key` is this message's own inbox key. Answers with the problem, or
  // undefined once it is done.
  private takeMark(id: string, key: string, payload: unknown, sender: Sender, team: number, now: Date): string | undefined {
    const sources = this.sources(id)
    const board = this.boardOf(id, team)
    if (!sources || !board || typeof payload !== 'object' || payload === null) return 'unreadable'
    const input = payload as Record<string, unknown>
    const stamp = now.toISOString()
    const author = sender.name.slice(0, LIMITS.author)
    // The element the sender chose on the page, and the game time on the board it was sent from, which dates it: a
    // time before the campaign's first day or past its clock is not believed, and the board's own clock is taken.
    const element = cleanElement(input.element)
    const dayOne = this.toc.dayOne(id, sources.campaign.gameTime)
    const gameTime = isMarkTime(input.gameTime) && input.gameTime >= dayOne && input.gameTime <= sources.campaign.gameTime ? input.gameTime : board.gameTime
    const stamped = { ...(element ? { element } : {}), gameTime }
    // A mark named by its key on the board, or by the inbox key it came in under while live; only one this board shows.
    const shown = new Set([...board.map.notes.map((n) => n.key), ...board.map.strokes.map((s) => lineKey(s.id)), ...board.map.strings.map((s) => stringKey(s.id))])
    const markOf = (ref: unknown): string | undefined => {
      if (!isMarkRef(ref)) return undefined
      const live = parseLiveRef(ref)
      let found: string | undefined = ref
      if (live) {
        const kept = this.liveRow(live.key)
        const row = kept?.ids[live.index]
        found = kept && row !== undefined && ['pin', 'line', 'string'].includes(kept.what) ? `${kept.what}:${row}` : undefined
      }
      return found && shown.has(found) ? found : undefined
    }
    if (input.op === 'pin') {
      const checked = cleanNewNote({ map: input.map, pos: input.pos, paper: input.paper, title: input.title, body: input.body, symbol: input.symbol, element: input.element, author }, sources.maps)
      if ('problem' in checked) return checked.problem
      if (this.toc.pins(id).length >= LIMITS.notes) return 'full'
      const { asGm: _asGm, ...pin } = checked.value
      this.keepLiveRow(key, 'pin', [this.toc.addPin(id, { ...pin, by: 'player', gameTime, createdAt: stamp, updatedAt: stamp })])
      return undefined
    }
    // The detail of a mark, written by whoever placed it: a note's own detail, or what is written of a line or string.
    if (input.op === 'detail') {
      const target = markOf(input.to)
      const text = cleanDetail(input.text)
      if (!target || 'problem' in text) return 'unreadable'
      const [what, n] = [target.slice(0, target.indexOf(':')), Number(target.slice(target.indexOf(':') + 1))]
      if (what === 'pin') {
        const pin = this.toc.pins(id).find((p) => p.id === n)
        if (!pin || pin.by === 'gm' || pin.author !== author) return 'not theirs'
        this.toc.updatePin(id, pin.id, { body: text.value }, stamp)
      } else if (what === 'line' || what === 'string') {
        const mark = what === 'line' ? this.toc.strokes(id).find((x) => x.id === n) : this.toc.strings(id).find((x) => x.id === n)
        if (!mark || mark.by === 'gm' || mark.author !== author) return 'not theirs'
        this.toc.setDetail(id, what, mark.id, text.value)
      } else return 'not theirs'
      return undefined
    }
    if (input.op === 'reply') {
      const target = markOf(input.to)
      if (!target) return 'not found'
      const checked = cleanReply({ target, body: input.text, author, element: input.element })
      if ('problem' in checked) return checked.problem
      if (this.toc.replies(id).length >= LIMITS.replies) return 'full'
      this.keepLiveRow(key, 'reply', [this.toc.addReply(id, { ...checked.value, by: 'player', gameTime, createdAt: stamp })])
      return undefined
    }
    if (input.op === 'link') {
      const a = markOf(input.a)
      const b = markOf(input.b)
      if (!a || !b || a === b) return 'not found'
      const links = this.toc.links(id)
      if (links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return 'linked already'
      if (links.length >= LIMITS.links) return 'full'
      this.keepLiveRow(key, 'link', [this.toc.addLink(id, { a, b, author, by: 'player', createdAt: stamp })])
      return undefined
    }
    if (input.op === 'lines') {
      const sheets = board.map.sheets.filter((s) => !s.old)
      // Each line with its own pencil; a page from before that sent one pen for all its lines.
      const strokes: { pen: unknown; points: unknown }[] = Array.isArray(input.strokes)
        ? (input.strokes as unknown[]).map((s) => (typeof s === 'object' && s !== null ? (s as { pen: unknown; points: unknown }) : { pen: undefined, points: undefined }))
        : Array.isArray(input.lines)
          ? (input.lines as unknown[]).map((points) => ({ pen: input.pen, points }))
          : []
      const checked = cleanStrokes(
        strokes.map((s) => ({ map: input.map, sheet: input.sheet, pen: s.pen, points: s.points, author })),
        sources.maps,
        sheets
      )
      if ('problem' in checked) return checked.problem
      if (this.toc.strokes(id).length + checked.value.length > LIMITS.strokes) return 'full'
      this.keepLiveRow(key, 'line', this.toc.addStrokes(id, checked.value.map((s) => ({ ...s, ...stamped, by: 'player' as const })), stamp))
      return undefined
    }
    if (input.op === 'string') {
      const checked = cleanString({ map: input.map, points: input.points, author }, sources.maps)
      if ('problem' in checked) return checked.problem
      if (this.toc.strings(id).length >= LIMITS.strings) return 'full'
      this.keepLiveRow(key, 'string', [this.toc.addString(id, { ...checked.value, ...stamped, by: 'player' }, stamp)])
      return undefined
    }
    if (input.op === 'erase') {
      const what = input.what
      if (what !== 'pin' && what !== 'line' && what !== 'string' && what !== 'reply' && what !== 'link') return 'unreadable'
      // The stored row: by its id, or the one a live mark became (a line message may hold several lines: `index`).
      let row: number | undefined
      if (Number.isInteger(input.id)) row = input.id as number
      else if (typeof input.live === 'string') {
        const kept = this.liveRow(input.live)
        if (kept?.what === what) row = kept.ids[Number.isInteger(input.index) ? (input.index as number) : 0]
      }
      if (row === undefined) return 'not found'
      if (what === 'pin') {
        const pin = this.toc.pins(id).find((p) => p.id === row)
        if (!pin) return 'not found'
        if (pin.by === 'gm') return 'the TOC’s'
        this.toc.removePin(id, pin.id)
      } else if (what === 'line') {
        const stroke = this.toc.strokes(id).find((s) => s.id === row)
        if (!stroke) return 'not found'
        if (stroke.by === 'gm') return 'the TOC’s'
        // Only a line on an overlay that board shows.
        if (!board.map.sheets.some((s) => s.id === stroke.sheet)) return 'not on this board'
        this.toc.removeStrokes(id, [stroke.id])
      } else if (what === 'string') {
        const string = this.toc.strings(id).find((s) => s.id === row)
        if (!string) return 'not found'
        if (string.by === 'gm') return 'the TOC’s'
        this.toc.removeString(id, string.id)
      } else if (what === 'reply') {
        // Only a reply under a mark this board shows.
        const reply = this.toc.replies(id).find((r) => r.id === row)
        if (!reply || !shown.has(reply.target)) return 'not found'
        if (reply.by === 'gm') return 'the TOC’s'
        this.toc.removeReply(id, reply.id)
      } else {
        const link = this.toc.links(id).find((l) => l.id === row)
        if (!link || !shown.has(link.a) || !shown.has(link.b)) return 'not found'
        if (link.by === 'gm') return 'the TOC’s'
        this.toc.removeLink(id, link.id)
      }
      return undefined
    }
    return 'unknown'
  }

  // Only what was kept under that key: it comes from a player's message, and may be a name every object is born with.
  private liveRow(key: string): { what: string; ids: number[] } | undefined {
    const rows = parse<Record<string, { what: string; ids: number[] }>>(this.get(LIVE_ROWS), {})
    return Object.hasOwn(rows, key) ? rows[key] : undefined
  }

  // What a live mark became once taken in, by its inbox key, so an erase sent while it was still live finds it.
  private keepLiveRow(key: string, what: 'pin' | 'line' | 'string' | 'reply' | 'link', ids: number[]): void {
    const rows = parse<Record<string, { what: string; ids: number[] }>>(this.get(LIVE_ROWS), {})
    rows[key] = { what, ids }
    this.put(LIVE_ROWS, JSON.stringify(Object.fromEntries(Object.entries(rows).slice(-SEEN_KEPT))))
  }

  // A player's debrief answers (proposal section 7), for the mission the board they sent it from has open for debrief,
  // cleaned to the questions that board shows. A player who sends again replaces their earlier answers. They wait on
  // Home's Debrief, where whoever fills in the debrief takes what the players agree on and chooses where they differ. One
  // sent before the mission was closed but taken in after is kept too, marked late: the player was told it was sent.
  private takeDebrief(id: string, payload: unknown, sender: Sender, team: number, sentAt: string, now: Date): string | undefined {
    if (typeof payload !== 'object' || payload === null) return 'unreadable'
    const input = payload as { mission?: unknown; answers?: unknown }
    const open = this.boardOf(id, team)?.debrief
    const mission = input.mission as number
    const late = open?.mission !== mission
    const questions = late ? this.closedDebrief(id, team, mission) : open.questions
    if (!questions) return 'That mission is not open for debrief.'
    const answers = cleanAnswers(input.answers, questions)
    if (Object.keys(answers).length === 0) return 'empty'
    this.campaigns.withDb(id, (db) => {
      const read = db.prepare('SELECT value FROM setting WHERE key = ?').get(DEBRIEFS) as { value: string } | undefined
      const all = parse<Record<string, PlayerDebrief[]>>(read?.value, {})
      const key = String(mission)
      const same = (d: PlayerDebrief) => (d.member !== undefined ? d.member === sender.member : sender.person !== 0 && d.person === sender.person)
      // Reports reach the app in no set order: an older set of answers never replaces a newer one.
      if ((all[key] ?? []).some((d) => same(d) && d.sentAt !== undefined && d.sentAt > sentAt)) return
      all[key] = [...(all[key] ?? []).filter((d) => !same(d) || (late && !d.late)), { person: sender.person, member: sender.member, name: sender.name, at: now.toISOString(), sentAt, ...(late ? { late: true as const } : {}), answers }]
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(DEBRIEFS, JSON.stringify(all))
    })
    return undefined
  }

  // The players' debrief questions of one of the team's closed missions, or undefined for any other.
  private closedDebrief(id: string, team: number, first: number): DebriefQuestion[] | undefined {
    const sources = this.sources(id)
    const mission = sources?.operations.map((o) => o.mission).find((m) => firstCycleOf(m) === first)
    if (!sources || !mission || mission.status !== 'closed' || mission.ron || (mission.team !== undefined && mission.team !== team)) return undefined
    return questionsFor(sources.campaign.profileId, missionTypesBuiltTo(mission, sources.items)).filter((q) => !q.gameMasterOnly)
  }

  // The same after a look in the inbox, for Home's Debrief when it opens, on Check for More and before a mission is
  // closed. An inbox that does not answer in time holds nothing up.
  async freshDebriefs(campaignId: unknown, mission: unknown): Promise<PlayerDebriefsView | undefined> {
    if (this.store && this.site.setup().inbox) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([this.collect(), new Promise((resolve) => (timer = setTimeout(resolve, DEBRIEF_WAIT)))])
      clearTimeout(timer)
    }
    return this.playerDebriefs(campaignId, mission)
  }

  // The answers players sent for a mission (its first cycle), and what they agree on. Shown on Home's Debrief in
  // either mode: it is the team's own account.
  playerDebriefs(campaignId: unknown, mission: unknown): PlayerDebriefsView | undefined {
    if (!isCampaignId(campaignId) || !Number.isInteger(mission)) return undefined
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    const players = this.campaigns.withDb(campaignId, (db) => {
      const read = db.prepare('SELECT value FROM setting WHERE key = ?').get(DEBRIEFS) as { value: string } | undefined
      return parse<Record<string, PlayerDebrief[]>>(read?.value, {})[String(mission)] ?? []
    })
    const sources = this.sources(campaignId)
    const built = sources?.operations.map((o) => o.mission).find((m) => firstCycleOf(m) === mission)
    const questions = questionsFor(campaign.profileId, built && sources ? missionTypesBuiltTo(built, sources.items) : undefined).filter((q) => !q.gameMasterOnly)
    const inTime = players.filter((p) => !p.late)
    return {
      players: inTime,
      merge: mergeDebriefs(questions, inTime),
      inbox: this.store !== undefined && this.site.setup().inbox !== undefined,
      late: players.filter((p) => p.late).map((p) => ({ name: p.name, at: p.at, answers: answeredQuestions(questions, p.answers).map(({ question, answer }) => ({ question, answer })) }))
    }
  }

  // --- Discord (proposal section 8) ---------------------------------------------------------------------------------

  private discordView(): DiscordView {
    const setup = this.site.setup()
    const last = (key: string) => parse<LastNotice | undefined>(this.get(key), undefined)
    const lastAnnounce = last(LAST_ANNOUNCE)
    const lastReceipts = last(LAST_RECEIPTS)
    return {
      ...(setup.webhook ? { webhook: webhookHint(setup.webhook) } : {}),
      off: setup.off,
      receipts: setup.receipts,
      hasBotToken: this.options.discordBotStore?.has() ?? false,
      ...(setup.app ? { commands: { appId: setup.app.id, install: installUrl(setup.app.id), ...(setup.inbox ? { endpoint: `${setup.inbox.url}/interactions` } : {}) } } : {}),
      ...(lastAnnounce ? { lastAnnounce } : {}),
      ...(lastReceipts ? { lastReceipts } : {})
    }
  }

  // What the channel has been told starts from what every board holds now, so a new webhook is not flooded with
  // everything already on the site.
  private baseline(): void {
    const announced: Record<string, string[]> = {}
    for (const b of this.built(0, '')) {
      announced[`${b.key}:${CAMPAIGN_NEWS}`] = this.newsOf(b).map((m) => m.key)
      for (const board of b.boards) announced[`${b.key}:${board.team.id}`] = boardMarks(board).map((m) => m.key)
    }
    this.put(ANNOUNCED, JSON.stringify(announced))
  }

  private newsOf = (b: BuiltCampaign) => campaignMarks({ name: b.entry.name, ...(b.ended !== undefined ? { ended: b.ended } : {}), otherSide: b.otherSide !== undefined, summaries: b.summaries })

  // Sets or removes the group's channel's webhook. A new one starts from what the boards hold now.
  async setWebhook(url: unknown): Promise<DiscordResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    const clean = url === null ? null : cleanWebhook(url)
    if (clean === undefined) return { ok: false, message: 'That is not a Discord webhook address. It starts with https://discord.com/api/webhooks/.' }
    const place = clean === null ? undefined : await webhookPlace(clean, this.options.discordFetch)
    this.site.saveSetup({ webhook: clean ?? undefined, place })
    if (clean !== null) this.baseline()
    await this.sendReceipts()
    return { ok: true, message: clean === null ? 'The channel’s webhook removed.' : 'The channel’s webhook saved.', view: this.view() }
  }

  async testWebhook(): Promise<DiscordResult> {
    const hook = this.site.setup().webhook
    if (!hook) return { ok: false, message: 'There is no webhook yet.' }
    const sent = await postWebhook(hook, 'Test from the Game Master’s app: news from the team boards will be posted here.', this.options.discordFetch)
    return sent.ok ? { ok: true, message: 'Posted a test to the channel.', view: this.view() } : sent
  }

  // Posts a link to a team's order on the site to the group's channel (the user, 11 December 2026: a link, never the
  // order itself as a file). Only from a click: the Game Master's on Campaign Setup, or the team's on Home, in
  // either mode, since the link opens only what the site already shows everyone. When the site is behind, it is
  // published first, so the link opens the order as it stands.
  async postOrder(campaignId: unknown, team: unknown, now = new Date()): Promise<DiscordResult> {
    if (!isCampaignId(campaignId) || !this.campaigns.get(campaignId)) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId
    const setup = this.site.setup()
    if (!setup.webhook) return { ok: false, message: 'Save the channel’s webhook on Player Access first.' }
    const board = typeof team === 'number' ? this.boardOf(id, team) : undefined
    if (!board) return { ok: false, message: 'That team is not active.' }
    if (!board.order) return { ok: false, message: `${board.team.name} has no order on its board to post.` }
    const shown = this.site.shown().find((c) => c.id === id)
    if (!shown) return { ok: false, message: 'Turn on Show on the site first: the link opens the order there.' }
    if (!setup.repo) return { ok: false, message: 'Set up the site on Player Access first.' }
    let published = ''
    if (!this.status().upToDate) {
      const sent = await this.publish(false, now)
      if (!sent.ok) return { ok: false, message: `The site could not be brought up to date first, so nothing was posted. ${sent.message}` }
      published = ` The site was published first; players see the newest order within about ${CACHE_MINUTES} minutes.`
    }
    const title = board.order.title.split('\n')[0]!.trim()
    const link = `${siteUrl(setup.repo)}#${shown.key}/${board.team.id}/${ORDER_ANCHOR}`
    const content = [`**${title}**`, `${board.team.name}, ${shown.name}`, `[Read the Order](${link})`].join('\n')
    const sent = await postWebhook(setup.webhook, content, this.options.discordFetch)
    if (!sent.ok) return sent
    return { ok: true, message: `Posted a link to ${board.team.name}'s order to the channel.${published}`, view: this.view() }
  }

  async setAnnounce(choice: unknown): Promise<DiscordResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    const given = (typeof choice === 'object' && choice !== null ? choice : {}) as { off?: unknown; receipts?: unknown }
    this.site.saveSetup({
      ...(Array.isArray(given.off) ? { off: ANNOUNCE_KINDS.filter((k) => (given.off as unknown[]).includes(k)) } : {}),
      ...(typeof given.receipts === 'boolean' ? { receipts: given.receipts } : {})
    })
    await this.sendReceipts()
    return { ok: true, message: 'Saved.', view: this.view() }
  }

  // Slash commands: keeps the Discord application's id and public key, registers /board, /status, /spotrep and /me on
  // the server the channel's webhook posts to (with the bot token, kept encrypted on this PC like the other tokens),
  // and gives the inbox the public key it checks Discord's requests with. The Game Master then pastes the inbox's
  // interactions address into the application's Interactions Endpoint URL; Discord tries it before it accepts it.
  async setupCommands(given: unknown): Promise<DiscordResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    const input = (typeof given === 'object' && given !== null ? given : {}) as { appId?: unknown; publicKey?: unknown; botToken?: unknown }
    const appId = typeof input.appId === 'string' ? input.appId.trim() : ''
    const publicKey = typeof input.publicKey === 'string' ? input.publicKey.trim().toLowerCase() : ''
    if (!isAppId(appId)) return { ok: false, message: 'The Application ID is a long number, on the application’s General Information page.' }
    if (!isPublicKey(publicKey)) return { ok: false, message: 'The Public Key is 64 letters and digits, on the same page as the Application ID.' }
    const setup = this.site.setup()
    if (!setup.inbox) return { ok: false, message: 'Set up the inbox first: it is what answers the commands.' }
    const store = this.options.discordBotStore
    if (typeof input.botToken === 'string' && input.botToken.trim() !== '') {
      if (!isBotToken(input.botToken.trim())) return { ok: false, message: 'That does not look like a bot token. Copy it from the application’s Bot page (Reset Token).' }
      store?.save(input.botToken.trim())
    }
    const bot = store?.load()
    if (!bot) return { ok: false, message: 'Paste the bot token: it is needed to add the commands to your server.' }
    // A webhook saved before its place was read is read now.
    const place = setup.place ?? (setup.webhook ? await webhookPlace(setup.webhook, this.options.discordFetch) : undefined)
    if (!place) return { ok: false, message: 'Save the channel’s webhook first: the commands go on the server it is in.' }
    const registered = await registerCommands(appId, place.guild, bot, this.options.discordFetch)
    if (!registered.ok) return registered
    this.site.saveSetup({ place, app: { id: appId, publicKey } })
    await this.sendReceipts()
    const told = parse<LastNotice | undefined>(this.get(LAST_RECEIPTS), undefined)
    if (told && !told.ok) return { ok: false, message: `The commands are on your server, but the inbox was not told the key: ${told.message}` }
    return {
      ok: true,
      message: `/board, /status, /spotrep and /me are on your server. Last step: in the Developer Portal, General Information, paste ${setup.inbox.url}/interactions as the Interactions Endpoint URL and save.`,
      view: this.view()
    }
  }

  // After a Publish: one message to the channel per board with anything new, naming the campaign (and the team, when
  // the campaign has several). What has been told is remembered only once Discord has it, so a failed post is tried
  // again at the next Publish. A board the channel has not seen before is taken as told, so it is not flooded. A campaign's
  // end and the release of its other side are posts of their own, once each.
  private async announce(built: BuiltCampaign[], url: string, now: Date): Promise<string | undefined> {
    const setup = this.site.setup()
    const announced = parse<Record<string, string[]>>(this.get(ANNOUNCED), {})
    const told: string[] = []
    const failed: string[] = []
    for (const b of built) {
      const own = `${b.key}:${CAMPAIGN_NEWS}`
      // A campaign whose boards the channel knows is known, if it was last published before campaigns had news of their own.
      const known = announced[own] ?? (Object.keys(announced).some((k) => k.startsWith(`${b.key}:`)) ? [] : undefined)
      const heard = new Set(known)
      for (const mark of this.newsOf(b)) {
        if (heard.has(mark.key)) continue
        if (setup.webhook && known !== undefined && !setup.off.includes(mark.kind)) {
          const sent = await postWebhook(setup.webhook, campaignPost(mark, `${url}#${b.key}`), this.options.discordFetch)
          if (!sent.ok) {
            failed.push(`${b.entry.name} (${sent.message})`)
            continue
          }
          told.push(b.entry.name)
        }
        heard.add(mark.key)
      }
      // Kept when the page is taken back or the campaign reopened, so that the same end is not told twice.
      announced[own] = [...heard]
      for (const board of b.boards) {
        const key = `${b.key}:${board.team.id}`
        const marks = boardMarks(board).map((m) => m.key)
        const before = announced[key]
        if (!setup.webhook || before === undefined) {
          announced[key] = marks
          continue
        }
        const lines = headlines(board, before, setup.off)
        if (lines.length > 0) {
          const where = b.boards.length > 1 ? `${b.entry.name} (${board.team.name})` : b.entry.name
          const sent = await postWebhook(setup.webhook, announcement(where, lines, `${url}#${b.key}/${board.team.id}`), this.options.discordFetch)
          if (!sent.ok) {
            failed.push(`${where} (${sent.message})`)
            continue
          }
          told.push(where)
        }
        announced[key] = marks
      }
    }
    const message = [told.length > 0 ? `Posted to Discord for ${[...new Set(told)].join(', ')}.` : '', failed.length > 0 ? `Could not post to Discord for ${failed.join('; ')}` : ''].filter(Boolean).join(' ')
    this.put(ANNOUNCED, JSON.stringify(announced))
    if (message) this.put(LAST_ANNOUNCE, JSON.stringify({ at: now.toISOString(), ok: failed.length === 0, message }))
    return message || undefined
  }

  // Tells the inbox who holds a code (each lookup's name and team: for receipts and the page's sign-in check, never a
  // signing key), the channel for receipts, each shown campaign's name, the site and the /me lines. Sent only when
  // that has changed since it was last sent.
  // Never throws: a campaign that cannot be read holds up neither collecting nor publishing.
  private async sendReceipts(now = new Date()): Promise<void> {
    try {
      await this.tellInbox(now)
    } catch (error) {
      this.put(LAST_RECEIPTS, JSON.stringify({ at: now.toISOString(), ok: false, message: `The inbox could not be told who holds a code: ${reasonOf(error)}` }))
    }
  }

  private async tellInbox(now: Date): Promise<void> {
    const setup = this.site.setup()
    const inbox = setup.inbox
    if (!inbox) return
    const people = this.people()
    const lookups: InboxConfig['lookups'] = {}
    const shownNow = this.site.shown()
    for (const c of this.codes()) {
      const person = people.find((p) => p.id === c.member)
      if (!person) continue
      const as = Object.fromEntries(shownNow.flatMap((s) => {
        const name = this.sender(c.member, s.id)?.name
        return name && name !== person.name ? [[s.key, name]] : []
      }))
      lookups[c.keys.lookup] = { name: person.name, ...(person.teamName ? { team: person.teamName } : {}), ...(Object.keys(as).length > 0 ? { as } : {}) }
    }
    const campaigns = Object.fromEntries(shownNow.map((c) => [c.key, c.name]))
    const publishedAt = this.get(PUBLISHED_AT)
    const config: InboxConfig = {
      lookups,
      ...(setup.receipts && setup.webhook ? { hook: setup.webhook } : {}),
      campaigns,
      me: this.options.meLines?.() ?? {},
      ...(setup.repo ? { site: siteUrl(setup.repo) } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(setup.app ? { discordKey: setup.app.publicKey } : {})
    }
    const sorted = (o: Record<string, unknown>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b))
    const print = createHash('sha256')
      .update(inbox.url)
      .update(JSON.stringify([sorted(config.lookups), config.hook ?? '', sorted(config.campaigns), sorted(config.me), config.site ?? '', config.publishedAt ?? '', config.discordKey ?? '']))
      .digest('hex')
    if (print === this.get(RECEIPTS_SENT)) return
    const result = await configureInbox(inbox, config, this.options.inboxFetch)
    const holders = Object.keys(lookups).length
    const message = result.ok ? `The inbox knows ${holders} ${holders === 1 ? 'code' : 'codes'}${config.hook ? ' and posts receipts to the channel' : ''}.` : result.message
    if (result.ok) this.put(RECEIPTS_SENT, print)
    this.put(LAST_RECEIPTS, JSON.stringify({ at: now.toISOString(), ok: result.ok, message }))
  }

  // --- The setup wizard (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 3) ---------------------------------------------

  async setup(): Promise<SetupView> {
    const level = this.get(LEVEL) ?? this.site.setup().level
    if (!SETUP_LEVELS.includes(level as SetupLevel)) return { steps: [], complete: false }
    const checks = parse<ConnectionChecks | undefined>(this.get(CONNECTIONS), undefined)
    const seen = parse<{ at: string } | undefined>(this.get(SEEN_BOARD), undefined)
    return setupSteps({ level: level as SetupLevel, boards: this.status(), view: this.view(), schedule: await this.schedule(), ...(checks ? { checks } : {}), ...(seen ? { seenAt: seen.at } : {}) })
  }

  async setSetupLevel(level: unknown): Promise<SetupView | { ok: false; message: string }> {
    if (!this.store) return { ok: false, message: NO_STORE }
    if (!SETUP_LEVELS.includes(level as SetupLevel)) return { ok: false, message: 'Choose Basic, Standard or Full.' }
    this.put(LEVEL, level as string)
    return this.setup()
  }

  // The Game Master saw the site work, where no inbox is there to say so (Basic).
  async confirmSeen(now = new Date()): Promise<SetupView | { ok: false; message: string }> {
    if (!this.store) return { ok: false, message: NO_STORE }
    this.put(SEEN_BOARD, JSON.stringify({ at: now.toISOString(), by: 'the Game Master' }))
    return this.setup()
  }

  // --- Invites (docs/OPEN_BOARDS_PROPOSAL.md section 6) ---------------------------------------------------------------

  // Gives each roster member who plays (in the group, in an active roster team) a new code and sends it to them in a
  // Discord direct message: those without a code, or everyone with `everyone`. A player with no Discord account on the
  // roster, or whom Discord will not let the bot message, is listed with their invite to hand over by hand: the only
  // time those codes are shown. No code is kept. `who`: one member's id, to send just them a new invite.
  async sendInvites(everyone: unknown = false, now = new Date(), who?: unknown): Promise<InvitesResult> {
    if (!this.store) return { ok: false, message: NO_STORE }
    const people = this.people()
    const players = people.filter((p) => p.plays)
    if (who !== undefined) {
      const person = people.find((p) => p.id === who)
      if (!person) return { ok: false, message: 'That player is not on the roster.' }
      if (!person.plays) return { ok: false, message: `${person.name} is not in an active roster team.` }
    }
    const targets = who !== undefined ? players.filter((p) => p.id === who) : everyone === true ? players : players.filter((p) => p.issuedAt === undefined)
    if (targets.length === 0) return { ok: false, message: players.length === 0 ? 'No one on the roster is in an active team yet.' : 'Everyone already has a code. Send new invites to everyone to replace them.' }

    const roster = this.roster()
    const bot = this.options.discordBotStore?.load()
    const url = this.view().url
    let gateway: { ok: true } | { ok: false; message: string } | undefined
    const connectOnce = async () => {
      if (!bot) return { ok: false as const, message: 'no bot token' }
      gateway ??= await identifyOnce(bot, this.options.openSocket)
      if (gateway.ok) this.options.gatewayMark?.mark()
      return gateway
    }
    const sent: string[] = []
    const handOver: HandOver[] = []
    for (const person of targets) {
      const issued = await this.issue(person.id, now)
      if (!issued.ok || !issued.code) {
        handOver.push({ name: person.name, reason: issued.ok ? 'no code was made' : issued.message, code: '', text: '' })
        continue
      }
      const words = { ...(person.teamName ? { team: person.teamName } : {}), name: person.name, ...(url ? { url } : {}), code: issued.code }
      const text = inviteText(words)
      const member = roster.members.find((m) => m.id === person.id)
      const keep = (reason: string) => handOver.push({ name: person.name, reason, code: issued.code!, text })
      if (!member?.discordId) {
        keep('no Discord account matched on the roster')
        continue
      }
      if (!bot) {
        keep('the app has no Discord bot token')
        continue
      }
      if (!this.options.gatewayMark?.done() && !(await connectOnce()).ok) {
        keep(`could not connect the bot to Discord (${gateway && !gateway.ok ? gateway.message : ''})`)
        continue
      }
      const message = inviteText({ ...words, discord: true })
      let dm = await sendDirect(bot, member.discordId, message, this.options.discordFetch)
      if (!dm.ok && dm.gateway && (await connectOnce()).ok) dm = await sendDirect(bot, member.discordId, message, this.options.discordFetch)
      if (dm.ok) sent.push(person.name)
      else keep(dm.message)
    }
    const message = `${sent.length > 0 ? `Sent ${sent.length} ${sent.length === 1 ? 'invite' : 'invites'} by Discord.` : 'No invite went by Discord.'}${handOver.length > 0 ? ` ${handOver.length} to hand over yourself (below).` : ''}${this.site.setup().inbox ? (parse<LastNotice | undefined>(this.get(LAST_RECEIPTS), undefined)?.ok ? ' The inbox knows the new codes, so they work now.' : ' The inbox could not be told yet; the app tries again within a minute while it is open.') : ' Set up the inbox for the codes to be of use: they are needed only to write.'}`
    return { ok: true, message, sent, handOver, view: this.view() }
  }

  // --- The Connections card (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 4) ------------------------------------------

  // The card as it stands: built from what the app keeps and the last outside checks. When those are an hour old or
  // missing, a check starts in the background and the card is drawn again when the window asks next.
  async connections(now = new Date()): Promise<ConnectionsView | undefined> {
    if (!this.store) return undefined
    const boards = this.status()
    const checks = parse<ConnectionChecks | undefined>(this.get(CONNECTIONS), undefined)
    if (boards.configured && (!checks || now.getTime() - Date.parse(checks.at) >= CHECK_MINUTES * 60_000) && !this.checking) void this.checkConnections(now).catch(() => undefined)
    const lines = connectionLines({ now, boards, view: this.view(), schedule: await this.schedule(), ...(checks ? { checks } : {}) })
    return { lines, ...(worstOf(lines) ? { worst: worstOf(lines)! } : {}), ...(checks ? { checkedAt: checks.at } : {}) }
  }

  // The outside checks: each reads only (the inbox's writes one small note of its own), and posts nothing anyone sees. A part that cannot be reached is left as it
  // was rather than turned red, since an unreachable service says nothing about the setup.
  async checkConnections(now = new Date()): Promise<ConnectionsView | undefined> {
    if (!this.store) return undefined
    if (this.checking) return this.checking
    const work = (async () => {
      this.checked = now.getTime()
      const before = parse<ConnectionChecks | undefined>(this.get(CONNECTIONS), undefined)
      const checks: ConnectionChecks = { at: now.toISOString() }
      const setup = this.site.setup()
      const token = this.options.tokenStore.load()
      if (setup.repo && token) {
        const pages = new GitHubPages(token, this.options.fetch)
        const check = await pages.check(setup.repo, this.siteId())
        const expires = await pages.expiry()
        checks.github = !check.ok
          ? { ok: false, message: check.message }
          : check.hasBranch && check.ours === false
            ? { ok: false, message: `the site on ${setup.repo} now holds something else` }
            : { ok: true, message: 'GitHub takes the token', ...(expires ? { expires } : {}) }
      }
      if (setup.inbox) {
        checks.inbox = await inboxAnswers(setup.inbox, this.options.inboxFetch)
        const cfToken = this.options.cfTokenStore?.load()
        const cf = cfToken ? await verifyCloudflareToken(cfToken, this.options.cfFetch) : undefined
        if (cf) checks.cloudflare = cf
        else if (before?.cloudflare) checks.cloudflare = before.cloudflare
      }
      if (setup.webhook) {
        const alive = (await webhookAlive(setup.webhook, this.options.discordFetch)) ?? before?.webhook
        if (alive) checks.webhook = alive
      }
      const bot = this.options.discordBotStore?.load()
      if (setup.app && setup.inbox && bot && setup.place) {
        const health = await commandsHealth(setup.app.id, [setup.place.guild], bot, `${setup.inbox.url}/interactions`, this.options.discordFetch)
        const kept: CheckResult | undefined = health ?? before?.commands
        if (kept) checks.commands = kept
      }
      const scheduler = this.options.scheduler
      if (scheduler && (await scheduler.isOn())) {
        const details = await scheduler.details()
        if (details) checks.schedule = scheduleResult(details)
      }
      this.put(CONNECTIONS, JSON.stringify(checks))
      return this.connections(now)
    })()
    this.checking = work
    try {
      return await work
    } finally {
      this.checking = undefined
    }
  }

  // --- Automatic Publish (docs/PLAYER_ACCESS_PROPOSAL.md section 10.1) -------------------------------------------------

  // The fingerprint at the last check, to wait until changes have stopped for a minute.
  private lastSeen: string | undefined
  private ticking = false
  // The collection under way, if any.
  private collecting: Promise<CollectResult> | undefined
  // When the inbox was last collected and the connections last checked, in this run of the app.
  private collected = 0
  private checked = 0
  private checking: Promise<ConnectionsView | undefined> | undefined

  // Run once a minute while the app is open (src/main/index.ts, never the e2e runner): collects the inbox every few
  // minutes, and publishes when what players would see has changed, has stayed the same since the last check, and the
  // last Publish was at least AUTO_GAP minutes ago, which keeps well inside GitHub's limit of about ten Pages builds an
  // hour. A gh-pages branch that is no longer the app's turns automatic Publish off rather than being written over.
  async autoTick(now = new Date()): Promise<boolean> {
    return this.round(now, false)
  }

  // The scheduled run with the app closed (`--scheduled` in src/main/index.ts): the inbox told and collected, then a
  // Publish if what players would see differs from the last Publish. It never runs an AI job: a player's spot report
  // is taken in as a proposal, which needs no model.
  async scheduledRun(now = new Date()): Promise<boolean> {
    return this.round(now, true)
  }

  async schedule(): Promise<ScheduleStatus> {
    const scheduler = this.options.scheduler
    return scheduler ? { available: true, on: await scheduler.isOn(), command: scheduler.commandLine() } : { available: false, on: false }
  }

  async setSchedule(on: unknown): Promise<{ ok: true; message: string; schedule: ScheduleStatus } | { ok: false; message: string }> {
    const scheduler = this.options.scheduler
    if (!scheduler) return { ok: false, message: 'Not available here.' }
    const result = await scheduler.set(on === true)
    return result.ok ? { ok: true, message: result.message, schedule: await this.schedule() } : result
  }

  // One automatic round. Whatever breaks it off is kept, and shown on the Connections card (`status`), so automatic
  // Publish never stops without a word.
  private async round(now: Date, once: boolean): Promise<boolean> {
    if (this.ticking || !this.store) return false
    this.ticking = true
    try {
      const published = await this.steps(now, once)
      if (this.get(ROUND_FAILED) !== undefined) this.store.remove(ROUND_FAILED)
      return published
    } catch (error) {
      this.put(ROUND_FAILED, `${reasonOf(error)}.`)
      return false
    } finally {
      this.ticking = false
    }
  }

  private async steps(now: Date, once: boolean): Promise<boolean> {
    if (once || now.getTime() - this.checked >= CHECK_MINUTES * 60_000) await this.checkConnections(now).catch(() => undefined)
    const setup = this.site.setup()
    if (setup.inbox) {
      // The inbox is told who holds a code whenever that changes, and collected every few minutes.
      await this.sendReceipts(now)
      if (once || now.getTime() - this.collected >= COLLECT_MINUTES * 60_000) {
        this.collected = now.getTime()
        await this.collect(now)
      }
    }
    if (!this.autoOn() || !setup.repo || !this.options.tokenStore.has()) return false
    if (this.unreadableShown()) return false
    const print = this.fingerprint()
    if (print === this.get(PRINT)) {
      this.lastSeen = undefined
      return false
    }
    if (!once && this.lastSeen !== print) {
      this.lastSeen = print
      return false
    }
    const last = parse<LastPublish | undefined>(this.get(LAST), undefined)
    if (now.getTime() - (last ? Date.parse(last.at) : 0) < AUTO_GAP * 60_000) return false
    const result = await this.send({ asGm: false, overwrite: false, now })
    if (result.ok) {
      this.lastSeen = undefined
      return true
    }
    if (result.overwrite) this.put(AUTO, 'off')
    return false
  }
}

export function registerPlayerAccessIpc(service: PlayerAccessService): void {
  ipcMain.handle('players:view', () => service.view())
  ipcMain.handle('players:issue', (_e, member) => service.issue(member))
  ipcMain.handle('players:revoke', (_e, member) => service.revoke(member))
  ipcMain.handle('players:github', () => service.github())
  ipcMain.handle('players:setToken', (_e, token) => service.setToken(token))
  ipcMain.handle('players:setRepo', (_e, repo) => service.setRepo(repo))
  ipcMain.handle('players:check', () => service.checkRepo())
  ipcMain.handle('players:publish', (_e, overwrite) => service.publish(overwrite === true))
  ipcMain.handle('players:status', (_e, id) => service.status(id))
  ipcMain.handle('players:setAuto', (_e, on) => service.setAuto(on))
  ipcMain.handle('players:cloudflare', () => service.cloudflare())
  ipcMain.handle('players:setCfToken', (_e, token) => service.setCloudflareToken(token))
  ipcMain.handle('players:setupInbox', () => service.setupInbox())
  ipcMain.handle('players:collect', () => service.collect())
  ipcMain.handle('players:setWebhook', (_e, url) => service.setWebhook(url))
  ipcMain.handle('players:testWebhook', () => service.testWebhook())
  ipcMain.handle('players:postOrder', (_e, id, team) => service.postOrder(id, team))
  ipcMain.handle('players:setAnnounce', (_e, choice) => service.setAnnounce(choice))
  ipcMain.handle('players:debriefs', (_e, id, mission, check) => (check === true ? service.freshDebriefs(id, mission) : service.playerDebriefs(id, mission)))
  ipcMain.handle('players:setupCommands', (_e, given) => service.setupCommands(given))
  ipcMain.handle('players:schedule', () => service.schedule())
  ipcMain.handle('players:setup', () => service.setup())
  ipcMain.handle('players:setupLevel', (_e, level) => service.setSetupLevel(level))
  ipcMain.handle('players:confirmSeen', () => service.confirmSeen())
  ipcMain.handle('players:sendInvites', (_e, everyone) => service.sendInvites(everyone === true))
  ipcMain.handle('players:sendInvite', (_e, member) => service.sendInvites(true, new Date(), member))
  ipcMain.handle('players:connections', () => service.connections())
  ipcMain.handle('players:checkConnections', () => service.checkConnections())
  ipcMain.handle('players:setSchedule', (_e, on) => service.setSchedule(on))
}

// Task Scheduler's last result, in words. 0 is success; 267009 is running now; 267011 is not run yet (Windows shows
// its last run as 1999 then).
export function scheduleResult(details: { lastRun?: string; result?: number }): CheckResult & { lastRun?: string } {
  const lastRun = details.lastRun && !/1999/.test(details.lastRun) ? details.lastRun : undefined
  if (details.result === undefined || details.result === 267011 || !lastRun) return { ok: true, message: 'on; not run yet' }
  if (details.result === 0) return { ok: true, message: `last ran ${lastRun}, completed`, lastRun }
  if (details.result === 267009) return { ok: true, message: 'running now', lastRun }
  return { ok: false, message: `last run ${lastRun} ended with code 0x${(details.result >>> 0).toString(16)}`, lastRun }
}
