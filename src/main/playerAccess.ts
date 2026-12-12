import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { ipcMain } from 'electron'
import { announcement, ANNOUNCE_KINDS, boardMarks, FROM_THE_BOARD, headlines, type AnnounceKind } from '../shared/announce'
import { teamBoard, teamBoards, type TeamBoard } from '../shared/board'
import type { Personnel } from '../shared/personnel'
import { cleanNewNote, cleanStrokes, cleanString, LIMITS } from '../shared/tocMap'
import { cleanAnswers, questionsFor } from '../shared/debrief'
import { missionTypesBuiltTo } from '../shared/briefing'
import { firstCycleOf } from '../shared/mission'
import { mergeDebriefs, type PlayerDebrief } from '../shared/debriefMerge'
import { DEFAULT_ITERATIONS, deriveKeys, newCode, newSalt, sealSite, toBase64, verifySubmission, type PlayerKeys, type SitePlayer } from '../shared/boardCrypto'
import { isCampaignId } from '../shared/campaign'
import type { BoardsStatus, CloudflareStatus, CollectResult, DiscordResult, DiscordView, GitHubStatus, LastCollect, LastNotice, LastPublish, PlayerAccessPerson, PlayerAccessResult, PlayerAccessView, PlayerDebriefsView, PreviewSiteResult, PublishResult, ScheduleStatus, InvitesResult, HandOver, SetupSource, TakeOverResult } from '../shared/playerAccess'
import { inviteText } from '../shared/playerAccess'
import { cleanSpot, spotText } from '../shared/spotReport'
import { ackInbox, CloudflareWorkers, configureInbox, inboxAnswers, readInbox, verifyCloudflareToken, type CfFetch, type InboxFetch, type InboxSettings, type ReceiptConfig } from './cloudflare'
import { connectionLines, worstOf, type CheckResult, type ConnectionChecks, type ConnectionsView } from '../shared/connections'
import { SETUP_LEVELS, setupSteps, type SetupLevel, type SetupView } from '../shared/playerSetup'
import { identifyOnce, postWebhookFiles, sendDirect, setWebhookAvatar, type OpenSocket, type WebhookFile } from './discord'
import { mapLabel } from '../shared/maps'
import { photoFileName, teamOrderPost } from '../shared/singleDiscord'
import { cleanWebhook, commandsHealth, installUrl, isAppId, isBotToken, isPublicKey, postWebhook, registerCommands, webhookAlive, webhookHint, webhookPlace, type DiscordFetch } from './discord'
import { nameOf, type Change } from '../shared/world'
import type { AccessService } from './access'
import type { KeyStore } from './ai/keyStore'
import { boardSources } from './board'
import { cleanRepo, GitHubPages, siteUrl, type Fetch, type SiteFile } from './github'
import type { MissionService } from './missionService'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import type { TaskScheduler } from './schedule'
import type { Roster } from '../shared/roster'
import { TocMapStore } from './storage/tocMapStore'
import { WorldStore } from './storage/worldStore'

// Player codes, the boards they open, and publishing them (docs/PLAYER_ACCESS_PROPOSAL.md sections 3 to 5 and 9).
// Kept in the campaign file's setting table, which never leaves the Game Master's PC unless the whole campaign is
// handed over:
//   players:salt         the campaign's salt for every code
//   players:iterations   PBKDF2 rounds, fixed when the salt is made
//   players:codes        per person: the keys derived from their code (never the code) and when it was issued
//   players:version      how many times the boards have been published
//   players:repo         the GitHub repository the site goes to, owner/name
//   players:siteId       a random id marking this campaign's site on that repository's gh-pages branch
//   players:lastPublish  when the last Publish happened, where to, and whether it worked
//   players:auto         on / off: automatic Publish (on by default once a Publish has worked)
//   players:publishedPrint  a fingerprint of what the last Publish put up, to tell when something has changed
//   players:inbox        the inbox Worker: its address, the app's key to read it, and where it lives on Cloudflare
//   players:seen         ids of the messages already taken in, so a message sent twice counts once
//   players:lastCollect  when the inbox was last collected and what came of it
//   players:lastBrought  the last collection that brought anything in, and from whom
//   players:discord      each team's Discord webhook, the kinds of headline switched off, and whether receipts are on
//   players:announced    per team, the keys of what its channel has been told about (announce.ts)
//   players:lastAnnounce when the app last posted headlines, and how that went
//   players:publishedAt  when a Publish last reached GitHub, for the inbox's /status
//   players:handedOver   set once this campaign's setup moved to another: where, and when
//   players:level        the setup wizard's level (basic, standard, full); players:seenAt when a board was first opened
//   players:connections  the last outside checks of the Connections card (connections.ts)
//   players:debriefs     per mission (its first cycle), each player's debrief answers sent from the board
//   players:receiptsSent a fingerprint of where receipts go, as last given to the inbox; players:lastReceipts how it went
// A code is shown once, when it is issued, and cannot be read back. Issuing again replaces it; revoking removes it,
// and the next Publish leaves the person out with a new key for the team.
//
// The GitHub token is the app's, not the campaign's: kept encrypted with safeStorage like the AI key, never sent to
// the window and never written into a campaign.

interface StoredCode {
  person: number
  keys: PlayerKeys
  issuedAt: string
}

const SALT = 'players:salt'
const ITERATIONS = 'players:iterations'
const CODES = 'players:codes'
const VERSION = 'players:version'
const REPO = 'players:repo'
const SITE_ID = 'players:siteId'
const LAST = 'players:lastPublish'
const AUTO = 'players:auto'
const INBOX = 'players:inbox'
const SEEN = 'players:seen'
const COLLECTED = 'players:lastCollect'
const BROUGHT = 'players:lastBrought'
// How often the inbox is collected while the app is open, and how many message ids are remembered against replays.
const DEBRIEFS = 'players:debriefs'
const CONNECTIONS = 'players:connections'
const AVATARS = 'players:avatars'
const LEVEL = 'players:level'
const HANDED_OVER = 'players:handedOver'
const SEEN_BOARD = 'players:seenAt'
// How often the outside checks of the Connections card run on their own.
export const CHECK_MINUTES = 60
const PUBLISHED_AT = 'players:publishedAt'
const DISCORD = 'players:discord'
const ANNOUNCED = 'players:announced'
const LAST_ANNOUNCE = 'players:lastAnnounce'
const RECEIPTS_SENT = 'players:receiptsSent'
const LAST_RECEIPTS = 'players:lastReceipts'

interface DiscordSettings {
  webhooks: Record<string, string>
  // Per team, the channel and server its webhook posts to, read from Discord when the webhook is saved.
  places: Record<string, { channel: string; guild: string }>
  off: AnnounceKind[]
  receipts: boolean
  // The Discord application whose slash commands the inbox answers.
  app?: { id: string; publicKey: string }
}

export const COLLECT_MINUTES = 5
const SEEN_KEPT = 2000
const PRINT = 'players:publishedPrint'
// GitHub Pages keeps each file for this long (max-age=600), so players may see the board before the last for up to
// this many minutes after a Publish.
export const CACHE_MINUTES = 10
// The least time between two automatic Publishes.
export const AUTO_GAP = 6

const get = (db: DatabaseSync, key: string): string | undefined => (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value
const put = (db: DatabaseSync, key: string, value: string): void => {
  db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
}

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
  // The Discord bot token's encrypted store: used only to register the slash commands.
  discordBotStore?: KeyStore
  // The roster, for each player's Discord account (docs/ROSTER_PROPOSAL.md section 5).
  roster?: () => Roster
  // Each campaign team's patch from the roster, by the campaign's team id.
  patches?: (campaignId: string) => Record<number, string>
  // The players' pages and The Wall (docs/PLAYER_PAGES_PROPOSAL.md), and each paired Discord account's /me line.
  personnel?: (campaignId: string) => Personnel | undefined
  meLines?: (campaignId: string) => Record<string, string>
  // Whether the bot has connected to Discord's gateway once, which Discord asks before it may send messages.
  gatewayMark?: { done(): boolean; mark(): void }
  openSocket?: OpenSocket
  // The Windows scheduled task (src/main/schedule.ts). Left out by the e2e runner and the tests.
  scheduler?: Pick<TaskScheduler, 'isOn' | 'set' | 'commandLine' | 'details'>
  // Turns a player's report into a proposal and applies it, or holds it (AiService.takePlayerReport).
  reports?: { take(campaignId: string, change: Change, summary: string, reason: string, now: Date): { outcome: 'applied' | 'held' | 'setAside'; message?: string } | undefined }
}

export class PlayerAccessService {
  private readonly world: WorldStore
  private readonly toc: TocMapStore
  private readonly iterations: number

  constructor(
    private readonly campaigns: CampaignStore,
    private readonly maps: Pick<MapStore, 'get'>,
    private readonly missions: Pick<MissionService, 'operations'>,
    // Whether the campaign is open in Dev mode: only the Game Master issues codes or publishes.
    private readonly isGm: (campaignId: string) => boolean,
    private readonly options: PlayerAccessOptions
  ) {
    this.world = new WorldStore(campaigns)
    this.toc = new TocMapStore(campaigns)
    this.iterations = options.iterations ?? DEFAULT_ITERATIONS
  }

  // What the boards are built from, with each team's patch from the roster.
  private sources(id: string) {
    const sources = boardSources(this.campaigns, this.maps, this.missions, id)
    const patches = this.options.patches?.(id)
    const personnel = this.options.personnel?.(id)
    if (!sources) return sources
    return { ...sources, ...(patches && Object.keys(patches).length > 0 ? { patches } : {}), ...(personnel ? { personnel } : {}) }
  }

  private codes(db: DatabaseSync): StoredCode[] {
    const text = get(db, CODES)
    return text ? (JSON.parse(text) as StoredCode[]) : []
  }

  // The campaign's salt and rounds, made the first time they are needed.
  private secret(db: DatabaseSync): { salt: string; iterations: number } {
    let salt = get(db, SALT)
    let iterations = Number(get(db, ITERATIONS))
    if (!salt || !Number.isInteger(iterations) || iterations <= 0) {
      salt = newSalt()
      iterations = this.iterations
      put(db, SALT, salt)
      put(db, ITERATIONS, String(iterations))
    }
    return { salt, iterations }
  }

  private siteId(db: DatabaseSync): string {
    let id = get(db, SITE_ID)
    if (!id) {
      id = toBase64(globalThis.crypto.getRandomValues(new Uint8Array(12))).replace(/[+/=]/g, '')
      put(db, SITE_ID, id)
    }
    return id
  }

  view(campaignId: unknown): PlayerAccessView | undefined {
    if (!isCampaignId(campaignId) || !this.campaigns.get(campaignId)) return undefined
    const state = this.world.state(campaignId)
    if (!state) return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      const codes = this.codes(db)
      const repo = get(db, REPO)
      const last = get(db, LAST)
      return {
        version: Number(get(db, VERSION) ?? 0),
        ...(repo ? { repo, url: siteUrl(repo) } : {}),
        ...(last ? { lastPublish: JSON.parse(last) as PlayerAccessView['lastPublish'] } : {}),
        ...(get(db, INBOX) ? { inbox: (JSON.parse(get(db, INBOX)!) as InboxSettings).url } : {}),
        ...(get(db, COLLECTED) ? { lastCollect: JSON.parse(get(db, COLLECTED)!) as LastCollect } : {}),
        ...(get(db, HANDED_OVER) ? { handedOver: JSON.parse(get(db, HANDED_OVER)!) as NonNullable<PlayerAccessView['handedOver']> } : {}),
        ...(get(db, BROUGHT) ? { lastBrought: JSON.parse(get(db, BROUGHT)!) as LastCollect } : {}),
        discord: this.discordView(
          db,
          state.team.filter((t) => t.values.status === 'active').map((t) => ({ id: t.id, name: nameOf('team', t.values) }))
        ),
        people: state.person.map((p) => {
          const teamId = typeof p.values.team === 'number' ? p.values.team : undefined
          const team = teamId === undefined ? undefined : state.team.find((t) => t.id === teamId)
          const code = codes.find((c) => c.person === p.id)
          return {
            id: p.id,
            name: [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' '),
            ...(team ? { team: team.id, teamName: nameOf('team', team.values) } : {}),
            status: String(p.values.status ?? ''),
            ...(code ? { issuedAt: code.issuedAt } : {})
          }
        })
      }
    })
  }

  // Issues a new code to a person, replacing any they had. The code is in the result and nowhere else.
  async issue(campaignId: unknown, person: unknown, now = new Date()): Promise<PlayerAccessResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Player codes can only be issued in Dev mode.' }
    const who = view.people.find((p) => p.id === person)
    if (!who) return { ok: false, message: 'That person is not in the task organization.' }
    if (who.team === undefined) return { ok: false, message: `Put ${who.name} in a team first: a code opens their team's board.` }
    const { salt, iterations } = this.campaigns.withDb(id, (db) => this.secret(db))
    const code = newCode()
    const keys = await deriveKeys(code, salt, iterations)
    this.campaigns.withDb(id, (db) => {
      const codes = this.codes(db).filter((c) => c.person !== who.id)
      put(db, CODES, JSON.stringify([...codes, { person: who.id, keys, issuedAt: now.toISOString() }]))
    })
    return { ok: true, view: this.view(id)!, code }
  }

  revoke(campaignId: unknown, person: unknown): PlayerAccessResult {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Player codes can only be revoked in Dev mode.' }
    this.campaigns.withDb(id, (db) => put(db, CODES, JSON.stringify(this.codes(db).filter((c) => c.person !== person))))
    return { ok: true, view: this.view(id)! }
  }

  // Every active team's board, encrypted for the people who hold a code. With nobody holding a code the index is
  // empty, so a site already published stops opening for anyone.
  private async seal(id: string, view: PlayerAccessView, version: number, now: Date) {
    const sources = this.sources(id)
    if (!sources) return undefined
    const { salt, iterations, codes } = this.campaigns.withDb(id, (db) => ({ ...this.secret(db), codes: this.codes(db) }))
    const publishedAt = now.toISOString()
    const inbox = this.inboxOf(id)?.url
    const boards = teamBoards(sources, { version, publishedAt, ...(inbox ? { inbox } : {}) })
    // A code opens the board of the team its person is in now.
    const players: SitePlayer[] = codes.flatMap((c) => {
      const team = view.people.find((p) => p.id === c.person)?.team
      return team === undefined ? [] : [{ team, keys: c.keys }]
    })
    return { site: await sealSite(boards, players, { salt, iterations, version, publishedAt }), codes: codes.length, boards }
  }

  // The boards as a Publish would make them now, for the try-out. Not a Publish: nothing is counted or sent.
  async build(campaignId: unknown, now = new Date()): Promise<PreviewSiteResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const sealed = await this.seal(campaignId as string, view, view.version + 1, now)
    if (!sealed) return { ok: false, message: 'That campaign was not found.' }
    if (sealed.codes === 0) return { ok: false, message: 'No one has a code yet. Issue one first.' }
    return { ok: true, ...sealed.site }
  }

  // --- GitHub ------------------------------------------------------------------------------------------------------

  github(): GitHubStatus {
    const store = this.options.tokenStore
    const token = store.load()
    return { hasToken: token !== undefined, ...(token ? { hint: `…${token.slice(-4)}` } : {}), encryptionAvailable: store.encryptionAvailable() }
  }

  setToken(campaignId: unknown, token: unknown): { ok: true; github: GitHubStatus } | { ok: false; message: string } {
    if (!isCampaignId(campaignId) || !this.isGm(campaignId)) return { ok: false, message: 'The GitHub token can only be changed in Dev mode.' }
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

  setRepo(campaignId: unknown, repo: unknown): PlayerAccessResult {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'The repository can only be changed in Dev mode.' }
    const clean = cleanRepo(repo)
    if (!clean) return { ok: false, message: 'Give the repository as owner/name, for example myname/team-boards.' }
    this.campaigns.withDb(id, (db) => {
      put(db, REPO, clean)
      // A campaign whose boards moved elsewhere has them again once it is given a site of its own.
      db.prepare('DELETE FROM setting WHERE key = ?').run(HANDED_OVER)
    })
    return { ok: true, view: this.view(id)! }
  }

  private ready(campaignId: unknown, asGm: boolean): { id: string; view: PlayerAccessView; repo: string; pages: GitHubPages; siteId: string } | { message: string } {
    const view = this.view(campaignId)
    if (!view) return { message: 'That campaign was not found.' }
    const id = campaignId as string
    if (asGm && !this.isGm(id)) return { message: 'Publishing is done in Dev mode.' }
    if (view.handedOver) return { message: `This campaign’s team boards moved to ${view.handedOver.name}.` }
    if (!view.repo) return { message: 'Name the GitHub repository first.' }
    const token = this.options.tokenStore.load()
    if (!token) return { message: 'Paste a GitHub token first.' }
    return { id, view, repo: view.repo, pages: new GitHubPages(token, this.options.fetch), siteId: this.campaigns.withDb(id, (db) => this.siteId(db)) }
  }

  // Reads only: the repository, the token's right to write, and whose gh-pages is there.
  async checkRepo(campaignId: unknown): Promise<PublishResult> {
    const ready = this.ready(campaignId, true)
    if ('message' in ready) return { ok: false, message: ready.message }
    const check = await ready.pages.check(ready.repo, ready.siteId)
    if (!check.ok) return check
    const where = !check.hasBranch ? 'Nothing is published there yet.' : check.ours ? 'This campaign’s boards are there.' : 'Its gh-pages branch holds something else, which a Publish would replace.'
    return { ok: true, message: `The token can write to ${ready.repo}. ${where}`, view: ready.view }
  }

  // --- What would change -------------------------------------------------------------------------------------------

  private webPrint: string | undefined

  // A fingerprint of what a Publish would put up, leaving out what changes every time (the version, the time, the
  // random keys): every board as built with a fixed stamp, who holds a code and for which team, and the page's own
  // files. Two equal fingerprints mean nothing a player could see has changed.
  private fingerprint(id: string): string | undefined {
    const view = this.view(id)
    const sources = view && this.sources(id)
    if (!view || !sources) return undefined
    const hash = createHash('sha256')
    const inbox = this.inboxOf(id)?.url
    hash.update(JSON.stringify(teamBoards(sources, { version: 0, publishedAt: '', ...(inbox ? { inbox } : {}) })))
    const codes = this.campaigns.withDb(id, (db) => this.codes(db))
    hash.update(JSON.stringify(codes.map((c) => [c.keys.lookup, view.people.find((p) => p.id === c.person)?.team ?? null])))
    if (this.webPrint === undefined && existsSync(this.options.webDir)) {
      const web = createHash('sha256')
      for (const f of filesUnder(this.options.webDir).sort((a, b) => a.path.localeCompare(b.path))) web.update(f.path).update(f.bytes)
      this.webPrint = web.digest('hex')
    }
    hash.update(this.webPrint ?? '')
    return hash.digest('hex')
  }

  // Automatic Publish is on unless the Game Master turned it off, and only once a Publish has worked.
  private autoOn(db: DatabaseSync): boolean {
    const set = get(db, AUTO)
    return set === 'on' || (set === undefined && Number(get(db, VERSION) ?? 0) > 0)
  }

  status(campaignId: unknown): BoardsStatus | undefined {
    const view = this.view(campaignId)
    if (!view) return undefined
    const id = campaignId as string
    const configured = view.repo !== undefined && this.options.tokenStore.has()
    const { published, auto } = this.campaigns.withDb(id, (db) => ({ published: get(db, PRINT), auto: this.autoOn(db) }))
    return {
      configured,
      auto,
      version: view.version,
      ...(view.url ? { url: view.url } : {}),
      ...(view.lastPublish ? { lastPublish: view.lastPublish } : {}),
      upToDate: view.version > 0 && published !== undefined && published === this.fingerprint(id)
    }
  }

  setAuto(campaignId: unknown, on: unknown): { ok: true; status: BoardsStatus } | { ok: false; message: string } {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Automatic publishing can only be changed in Dev mode.' }
    this.campaigns.withDb(id, (db) => put(db, AUTO, on === true ? 'on' : 'off'))
    return { ok: true, status: this.status(id)! }
  }

  // --- Publishing --------------------------------------------------------------------------------------------------

  // Builds every board, encrypts it and replaces the repository's gh-pages branch with the page and the boards.
  // `overwrite` is the Game Master's yes to writing over a gh-pages branch this campaign did not make.
  async publish(campaignId: unknown, overwrite = false, now = new Date()): Promise<PublishResult> {
    return this.send(campaignId, { asGm: true, overwrite, now })
  }

  private async send(campaignId: unknown, { asGm, overwrite, now }: { asGm: boolean; overwrite: boolean; now: Date }): Promise<PublishResult> {
    const ready = this.ready(campaignId, asGm)
    if ('message' in ready) return { ok: false, message: ready.message }
    const { id, view, repo, pages, siteId } = ready
    if (!existsSync(join(this.options.webDir, 'index.html'))) return { ok: false, message: 'The players’ page has not been built. Run npm run build:web, or restart with npm run dev.' }
    const version = view.version + 1
    const print = this.fingerprint(id)
    const sealed = await this.seal(id, view, version, now)
    if (!sealed) return { ok: false, message: 'That campaign was not found.' }
    const files: SiteFile[] = [
      ...filesUnder(this.options.webDir),
      ...Object.entries(sealed.site.files).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) })),
      { path: '.nojekyll', bytes: new Uint8Array() }
    ]
    const result = await pages.publish(repo, siteId, files, overwrite)
    const record = (ok: boolean, message: string) =>
      this.campaigns.withDb(id, (db) => {
        // The version counts only a Publish that reached GitHub.
        if (ok) {
          put(db, VERSION, String(version))
          put(db, PUBLISHED_AT, now.toISOString())
          if (print) put(db, PRINT, print)
        }
        put(db, LAST, JSON.stringify({ at: now.toISOString(), ok, message, repo, ...(ok ? { version } : {}), ...(asGm ? {} : { automatic: true }) }))
      })
    if (!result.ok) {
      if (!result.overwrite || !asGm) record(false, result.message)
      return { ok: false, message: result.message, ...(result.overwrite ? { overwrite: true } : {}) }
    }
    const announced = await this.announce(id, sealed.boards, view.url, now)
    const message = `Published version ${version}: ${sealed.site.boards} ${sealed.site.boards === 1 ? 'board' : 'boards'} for ${sealed.site.players} ${sealed.site.players === 1 ? 'player' : 'players'}, ${result.uploaded} of ${result.files} files sent. Players see it within about ${CACHE_MINUTES} minutes, as GitHub keeps each file that long.${announced ? ` ${announced}` : ''}`
    record(true, message)
    // The inbox answers /status with when the boards were last published.
    await this.sendReceipts(id, now)
    return { ok: true, message, view: this.view(id)! }
  }

  // --- The inbox (proposal sections 6 and 10.3) ------------------------------------------------------------------------

  private inboxOf(id: string): InboxSettings | undefined {
    const text = this.campaigns.withDb(id, (db) => get(db, INBOX))
    return text ? (JSON.parse(text) as InboxSettings) : undefined
  }

  cloudflare(): CloudflareStatus {
    const token = this.options.cfTokenStore?.load()
    return { hasToken: token !== undefined, ...(token ? { hint: `…${token.slice(-4)}` } : {}) }
  }

  setCloudflareToken(campaignId: unknown, token: unknown): { ok: true; cloudflare: CloudflareStatus } | { ok: false; message: string } {
    if (!isCampaignId(campaignId) || !this.isGm(campaignId)) return { ok: false, message: 'The Cloudflare token can only be changed in Dev mode.' }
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

  // Deploys (or updates) the campaign's inbox Worker. The boards carry its address from the next Publish.
  async setupInbox(campaignId: unknown): Promise<PublishResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'The inbox is set up in Dev mode.' }
    if (!view.url) return { ok: false, message: 'Set up publishing to GitHub first: the inbox takes reports only from your boards’ site.' }
    const token = this.options.cfTokenStore?.load()
    if (!token || !this.options.workerSource) return { ok: false, message: 'Paste a Cloudflare token first.' }
    const existing = this.inboxOf(id)
    const siteId = this.campaigns.withDb(id, (db) => this.siteId(db))
    const script = existing?.script ?? `rwbm-${siteId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}`
    const key = existing?.key ?? toBase64(globalThis.crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, '')
    const origin = new URL(view.url).origin
    const deployed = await new CloudflareWorkers(token, this.options.cfFetch).deploy({ script, source: this.options.workerSource, origin, key, ...(existing ? { existing } : {}) })
    if (!deployed.ok) return deployed
    this.campaigns.withDb(id, (db) => {
      put(db, INBOX, JSON.stringify(deployed.inbox))
      db.prepare('DELETE FROM setting WHERE key = ?').run(RECEIPTS_SENT)
    })
    await this.sendReceipts(id)
    return { ok: true, message: `The inbox is up at ${deployed.inbox.url} (Cloudflare account ${deployed.accountName}). Publish, and players can send spot reports from their boards.`, view: this.view(id)! }
  }

  // Takes in what players sent: each message signed by a code that is still issued becomes a proposal, applied on
  // its own or held for the Game Master (Player reports, autonomy.ts). Unsigned, wrongly signed, revoked, repeated
  // or malformed messages are dropped. Everything read is then deleted from the inbox.
  async collect(campaignId: unknown, asGm = true, now = new Date()): Promise<CollectResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (asGm && !this.isGm(id)) return { ok: false, message: 'The inbox is checked in Dev mode.' }
    const inbox = this.inboxOf(id)
    if (!inbox) return { ok: false, message: 'Set up the inbox first.' }
    const reports = this.options.reports
    const campaign = this.campaigns.get(id)!
    const counts = { taken: 0, held: 0, dropped: 0 }
    let marks = 0
    let debriefs = 0
    // Who sent what was taken in or is waiting, for the message: per person, counts of each kind.
    const senders = new Map<string, { report: number; mark: number; debrief: number }>()
    const credit = (name: string, kind: 'report' | 'mark' | 'debrief') => {
      const c = senders.get(name) ?? { report: 0, mark: 0, debrief: 0 }
      c[kind]++
      senders.set(name, c)
    }
    for (let round = 0; round < 5; round++) {
      const read = await readInbox(inbox, this.options.inboxFetch)
      if (!read.ok) {
        this.campaigns.withDb(id, (db) => put(db, COLLECTED, JSON.stringify({ at: now.toISOString(), ok: false, message: read.message, ...counts })))
        return { ok: false, message: read.message }
      }
      const codes = this.campaigns.withDb(id, (db) => this.codes(db))
      const seen = new Set<string>(this.campaigns.withDb(id, (db) => JSON.parse(get(db, SEEN) ?? '[]') as string[]))
      const people = this.view(id)!.people
      for (const message of read.messages) {
        let raw: unknown
        try {
          raw = JSON.parse(message.text)
        } catch {
          counts.dropped++
          continue
        }
        const lookup = (raw as { lookup?: unknown } | null)?.lookup
        const code = codes.find((c) => c.keys.lookup === lookup)
        const signed = code ? await verifySubmission(code.keys.signKey, raw) : undefined
        if (!code || !signed || seen.has(signed.id)) {
          counts.dropped++
          continue
        }
        seen.add(signed.id)
        const person = people.find((p) => p.id === code.person)
        // A board opened: kept once for the setup wizard, and not counted as anything taken in.
        if (signed.kind === 'opened') {
          if (person) this.campaigns.withDb(id, (db) => get(db, SEEN_BOARD) ?? put(db, SEEN_BOARD, JSON.stringify({ at: now.toISOString(), by: person.name })))
          continue
        }
        if (signed.kind === 'debrief') {
          if (person && this.takeDebrief(id, signed.payload, person, signed.sentAt, now) === undefined) {
            counts.taken++
            debriefs++
            credit(person.name, 'debrief')
          } else counts.dropped++
          continue
        }
        if (signed.kind === 'map') {
          if (person && this.takeMark(id, signed.payload, person, now) === undefined) {
            counts.taken++
            marks++
            credit(person.name, 'mark')
          } else counts.dropped++
          continue
        }
        const spot = cleanSpot(signed.payload, campaign.maps)
        if ('problem' in spot || !person) {
          counts.dropped++
          continue
        }
        const who = `${person.name}${person.teamName ? ` (${person.teamName})` : ''}`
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
        const outcome = reports?.take(id, change, `Spot report from ${who}: ${text.slice(0, 120)}`, `Spot report from ${who}, sent from the team board ${signed.sentAt}.`, now)
        if (outcome?.outcome === 'applied' || outcome?.outcome === 'held') {
          if (outcome.outcome === 'applied') counts.taken++
          else counts.held++
          credit(person.name, 'report')
        } else counts.dropped++
      }
      this.campaigns.withDb(id, (db) => put(db, SEEN, JSON.stringify([...seen].slice(-SEEN_KEPT))))
      await ackInbox(inbox, read.messages.map((m) => m.key), this.options.inboxFetch)
      if (!read.more) break
    }
    const total = counts.taken + counts.held + counts.dropped
    const spots = counts.taken - marks - debriefs
    const parts = [
      spots > 0 || (marks === 0 && debriefs === 0 && counts.held === 0) ? `${spots} ${spots === 1 ? 'report' : 'reports'} taken in` : '',
      marks > 0 ? `${marks} ${marks === 1 ? 'mark' : 'marks'} put on the Operations Map` : '',
      debriefs > 0 ? `${debriefs} ${debriefs === 1 ? 'debrief' : 'debriefs'} for After Action` : '',
      counts.held > 0 ? `${counts.held} waiting under Approvals` : '',
      counts.dropped > 0 ? `${counts.dropped} dropped (unsigned, repeated or not readable)` : ''
    ].filter(Boolean)
    const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
    const from = [...senders]
      .map(([name, c]) => `${name} (${[c.report ? plural(c.report, 'report') : '', c.mark ? plural(c.mark, 'mark') : '', c.debrief ? plural(c.debrief, 'debrief') : ''].filter(Boolean).join(', ')})`)
      .join(', ')
    const message = total === 0 ? 'Nothing new in the inbox.' : `${parts.join(', ')}.${from ? ` From ${from}.` : ''}`
    this.campaigns.withDb(id, (db) => {
      const record = JSON.stringify({ at: now.toISOString(), ok: true, message, ...counts })
      put(db, COLLECTED, record)
      if (total > 0) put(db, BROUGHT, record)
    })
    return { ok: true, message, ...counts }
  }

  // A mark a player sent for the Operations Map (mapMark.ts), checked by the TOC Map's own rules and stored as the TOC
  // Map stores what is pinned or drawn there, signed with the player's name. Lines go only on an overlay the
  // player's own board shows (the standing one, or one of the team's own missions still under way), so nothing a
  // player draws reaches another team's board. Answers with the problem, or undefined once it is stored.
  private takeMark(id: string, payload: unknown, person: PlayerAccessPerson, now: Date): string | undefined {
    const sources = this.sources(id)
    if (!sources || person.team === undefined || typeof payload !== 'object' || payload === null) return 'unreadable'
    const input = payload as Record<string, unknown>
    const stamp = now.toISOString()
    if (input.op === 'pin') {
      const checked = cleanNewNote({ map: input.map, pos: input.pos, paper: input.paper, title: input.title, body: input.body, author: person.name.slice(0, LIMITS.author) }, sources.maps)
      if ('problem' in checked) return checked.problem
      if (this.toc.pins(id).length >= LIMITS.notes) return 'full'
      const { asGm: _asGm, ...pin } = checked.value
      this.toc.addPin(id, { ...pin, by: 'player', gameTime: sources.campaign.gameTime, createdAt: stamp, updatedAt: stamp })
      return undefined
    }
    if (input.op === 'lines') {
      const sheets = (teamBoard(sources, person.team, { version: 0, publishedAt: '' })?.map.sheets ?? []).filter((s) => !s.old)
      // Each line with its own pencil; a page from before that sent one pen for all its lines.
      const strokes: { pen: unknown; points: unknown }[] = Array.isArray(input.strokes)
        ? (input.strokes as unknown[]).map((s) => (typeof s === 'object' && s !== null ? (s as { pen: unknown; points: unknown }) : { pen: undefined, points: undefined }))
        : Array.isArray(input.lines)
          ? (input.lines as unknown[]).map((points) => ({ pen: input.pen, points }))
          : []
      const checked = cleanStrokes(
        strokes.map((s) => ({ map: input.map, sheet: input.sheet, pen: s.pen, points: s.points })),
        sources.maps,
        sheets
      )
      if ('problem' in checked) return checked.problem
      if (this.toc.strokes(id).length + checked.value.length > LIMITS.strokes) return 'full'
      this.toc.addStrokes(id, checked.value, stamp)
      return undefined
    }
    if (input.op === 'string') {
      const checked = cleanString({ map: input.map, points: input.points }, sources.maps)
      if ('problem' in checked) return checked.problem
      if (this.toc.strings(id).length >= LIMITS.strings) return 'full'
      this.toc.addString(id, checked.value, stamp)
      return undefined
    }
    return 'unknown'
  }

  // A player's debrief answers (proposal section 7), for the mission their own board has open for debrief, cleaned to
  // the questions their board shows. A player who sends again replaces their earlier answers. They wait on After
  // Action, where whoever fills in the debrief takes what the players agree on and chooses where they differ.
  private takeDebrief(id: string, payload: unknown, person: PlayerAccessPerson, sentAt: string, now: Date): string | undefined {
    const sources = this.sources(id)
    if (!sources || person.team === undefined || typeof payload !== 'object' || payload === null) return 'unreadable'
    const input = payload as { mission?: unknown; answers?: unknown }
    const open = teamBoard(sources, person.team, { version: 0, publishedAt: '' })?.debrief
    if (!open || open.mission !== input.mission) return 'That mission is not open for debrief.'
    const answers = cleanAnswers(input.answers, open.questions)
    if (Object.keys(answers).length === 0) return 'empty'
    this.campaigns.withDb(id, (db) => {
      const all = JSON.parse(get(db, DEBRIEFS) ?? '{}') as Record<string, PlayerDebrief[]>
      const key = String(open.mission)
      const before = (all[key] ?? []).find((d) => d.person === person.id)
      // Reports reach the app in no set order: an older set of answers never replaces a newer one.
      if (before?.sentAt && before.sentAt > sentAt) return
      all[key] = [...(all[key] ?? []).filter((d) => d.person !== person.id), { person: person.id, name: person.name, at: now.toISOString(), sentAt, answers }]
      put(db, DEBRIEFS, JSON.stringify(all))
    })
    return undefined
  }

  // The answers players sent for a mission (its first cycle), and what they agree on. Shown on After Action in
  // either mode: it is the team's own account.
  playerDebriefs(campaignId: unknown, mission: unknown): PlayerDebriefsView | undefined {
    if (!isCampaignId(campaignId) || !Number.isInteger(mission)) return undefined
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    const players = this.campaigns.withDb(campaignId, (db) => (JSON.parse(get(db, DEBRIEFS) ?? '{}') as Record<string, PlayerDebrief[]>)[String(mission)] ?? [])
    const sources = this.sources(campaignId)
    const built = sources?.operations.map((o) => o.mission).find((m) => firstCycleOf(m) === mission)
    const questions = questionsFor(campaign.profileId, built && sources ? missionTypesBuiltTo(built, sources.items) : undefined).filter((q) => !q.gameMasterOnly)
    return { players, merge: mergeDebriefs(questions, players) }
  }

  // --- Discord (proposal section 8, and the receipts of section 10.3) -------------------------------------------------

  private discordOf(db: DatabaseSync): DiscordSettings {
    const text = get(db, DISCORD)
    const stored = text ? (JSON.parse(text) as Partial<DiscordSettings>) : {}
    return {
      webhooks: stored.webhooks ?? {},
      places: stored.places ?? {},
      off: (stored.off ?? []).filter((k) => ANNOUNCE_KINDS.includes(k)),
      receipts: stored.receipts !== false,
      ...(stored.app ? { app: stored.app } : {})
    }
  }

  private discordView(db: DatabaseSync, teams: { id: number; name: string }[]): DiscordView {
    const settings = this.discordOf(db)
    const last = (key: string) => {
      const text = get(db, key)
      return text ? (JSON.parse(text) as LastNotice) : undefined
    }
    const lastAnnounce = last(LAST_ANNOUNCE)
    const lastReceipts = last(LAST_RECEIPTS)
    return {
      teams: teams.map((t) => {
        const hook = settings.webhooks[String(t.id)]
        return { ...t, ...(hook ? { webhook: webhookHint(hook) } : {}) }
      }),
      off: settings.off,
      receipts: settings.receipts,
      hasBotToken: this.options.discordBotStore?.has() ?? false,
      ...(settings.app ? { commands: { appId: settings.app.id, install: installUrl(settings.app.id), ...(get(db, INBOX) ? { endpoint: `${(JSON.parse(get(db, INBOX)!) as InboxSettings).url}/interactions` } : {}) } } : {}),
      ...(lastAnnounce ? { lastAnnounce } : {}),
      ...(lastReceipts ? { lastReceipts } : {})
    }
  }

  // The marks a team's channel has been told about start from what its board holds now, so a new webhook is not
  // flooded with everything already on the board.
  private baseline(id: string, team: number): void {
    const sources = this.sources(id)
    const board = sources && teamBoards(sources, { version: 0, publishedAt: '' }).find((b) => b.team.id === team)
    this.campaigns.withDb(id, (db) => {
      const announced = JSON.parse(get(db, ANNOUNCED) ?? '{}') as Record<string, string[]>
      announced[String(team)] = board ? boardMarks(board).map((m) => m.key) : []
      put(db, ANNOUNCED, JSON.stringify(announced))
    })
  }

  // Sets or removes a team's webhook. A new one starts from what the team's board holds now.
  async setWebhook(campaignId: unknown, team: unknown, url: unknown): Promise<DiscordResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Discord is set up in Dev mode.' }
    const known = view.discord.teams.find((t) => t.id === team)
    if (!known) return { ok: false, message: 'That team is not active.' }
    const clean = url === null ? null : cleanWebhook(url)
    if (clean === undefined) return { ok: false, message: 'That is not a Discord webhook address. It starts with https://discord.com/api/webhooks/.' }
    const place = clean === null ? undefined : await webhookPlace(clean, this.options.discordFetch)
    this.campaigns.withDb(id, (db) => {
      const settings = this.discordOf(db)
      delete settings.places[String(known.id)]
      if (clean === null) delete settings.webhooks[String(known.id)]
      else settings.webhooks[String(known.id)] = clean
      if (place) settings.places[String(known.id)] = place
      put(db, DISCORD, JSON.stringify(settings))
    })
    if (clean !== null) this.baseline(id, known.id)
    await this.sendReceipts(id)
    await this.syncAvatars(id)
    return { ok: true, message: clean === null ? `${known.name}'s webhook removed.` : `${known.name}'s webhook saved.`, view: this.view(id)! }
  }

  async testWebhook(campaignId: unknown, team: unknown): Promise<DiscordResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Discord is set up in Dev mode.' }
    const known = view.discord.teams.find((t) => t.id === team)
    const hook = known && this.campaigns.withDb(id, (db) => this.discordOf(db).webhooks[String(known.id)])
    if (!known || !hook) return { ok: false, message: 'That team has no webhook.' }
    const sent = await postWebhook(hook, `Test from the Game Master's app: news of ${known.name}'s board will be posted here.`, this.options.discordFetch)
    return sent.ok ? { ok: true, message: `Posted a test to ${known.name}'s channel.`, view } : sent
  }

  // Posts a team's order to its own channel, as its board shows it: the order and its FRAGOs as a text file, with the
  // file photos (the user's choice of 11 December 2026). The one campaign post that carries an order's words, so it
  // goes only from the Game Master's click and only to that team's channel; teamOrderPost holds what it may carry.
  async postOrder(campaignId: unknown, team: unknown): Promise<DiscordResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'An order is posted to Discord in Dev mode.' }
    const known = view.discord.teams.find((t) => t.id === team)
    if (!known) return { ok: false, message: 'That team is not active.' }
    const hook = this.campaigns.withDb(id, (db) => this.discordOf(db).webhooks[String(known.id)])
    if (!hook) return { ok: false, message: `${known.name} has no webhook. Save one for its channel first.` }
    const sources = this.sources(id)
    const board = sources && teamBoards(sources, { version: 0, publishedAt: '' }).find((b) => b.team.id === known.id)
    const op = board?.order && sources!.operations.find((o) => firstCycleOf(o.mission) === board.order!.mission)
    const post = board && teamOrderPost(board, sources!.guidance.order.document, mapLabel(op?.mission.map ?? sources!.campaign.maps[0] ?? ''))
    if (!post) return { ok: false, message: `${known.name} has no order on its board to post.` }
    const photos: WebhookFile[] = post.photos.flatMap((p, i) => {
      const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(p.dataUrl)
      return m ? [{ name: photoFileName(p.name, i, m[1] === 'png' ? 'png' : 'jpg'), type: `image/${m[1]}`, data: Buffer.from(m[2]!, 'base64') }] : []
    })
    const files: WebhookFile[] = [{ name: post.fileName, type: 'text/plain; charset=utf-8', data: Buffer.from(post.text, 'utf8') }, ...photos]
    const sent = await postWebhookFiles(hook, post.content, files, this.options.discordFetch)
    if (!sent.ok) return sent
    return { ok: true, message: `Posted ${known.name}'s order to its channel${photos.length > 0 ? `, with ${photos.length === 1 ? 'a file photo' : `${photos.length} file photos`}` : ''}.`, view }
  }

  async setAnnounce(campaignId: unknown, choice: unknown): Promise<DiscordResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Discord is set up in Dev mode.' }
    const given = (typeof choice === 'object' && choice !== null ? choice : {}) as { off?: unknown; receipts?: unknown }
    this.campaigns.withDb(id, (db) => {
      const settings = this.discordOf(db)
      if (Array.isArray(given.off)) settings.off = ANNOUNCE_KINDS.filter((k) => (given.off as unknown[]).includes(k))
      if (typeof given.receipts === 'boolean') settings.receipts = given.receipts
      put(db, DISCORD, JSON.stringify(settings))
    })
    await this.sendReceipts(id)
    return { ok: true, message: 'Saved.', view: this.view(id)! }
  }

  // Slash commands: keeps the Discord application's id and public key, registers /board, /status and /spotrep on every
  // server a team's webhook posts to (with the bot token, kept encrypted on this PC like the other tokens), and gives
  // the inbox the public key it checks Discord's requests with. The Game Master then pastes the inbox's interactions
  // address into the application's Interactions Endpoint URL; Discord tries it before it accepts it.
  async setupCommands(campaignId: unknown, given: unknown): Promise<DiscordResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Discord is set up in Dev mode.' }
    const input = (typeof given === 'object' && given !== null ? given : {}) as { appId?: unknown; publicKey?: unknown; botToken?: unknown }
    const appId = typeof input.appId === 'string' ? input.appId.trim() : ''
    const publicKey = typeof input.publicKey === 'string' ? input.publicKey.trim().toLowerCase() : ''
    if (!isAppId(appId)) return { ok: false, message: 'The Application ID is a long number, on the application’s General Information page.' }
    if (!isPublicKey(publicKey)) return { ok: false, message: 'The Public Key is 64 letters and digits, on the same page as the Application ID.' }
    const inbox = this.inboxOf(id)
    if (!inbox) return { ok: false, message: 'Set up the inbox first: it is what answers the commands.' }
    const store = this.options.discordBotStore
    if (typeof input.botToken === 'string' && input.botToken.trim() !== '') {
      if (!isBotToken(input.botToken.trim())) return { ok: false, message: 'That does not look like a bot token. Copy it from the application’s Bot page (Reset Token).' }
      store?.save(input.botToken.trim())
    }
    const bot = store?.load()
    if (!bot) return { ok: false, message: 'Paste the bot token: it is needed to add the commands to your server.' }
    // Webhooks saved before their place was read are read now.
    const settings = this.campaigns.withDb(id, (db) => this.discordOf(db))
    for (const [team, hook] of Object.entries(settings.webhooks)) {
      if (settings.places[team]) continue
      const place = await webhookPlace(hook, this.options.discordFetch)
      if (place) settings.places[team] = place
    }
    const guilds = [...new Set(Object.values(settings.places).map((p) => p.guild))]
    if (guilds.length === 0) return { ok: false, message: 'Save a team’s webhook first: the commands go on the server its channel is in.' }
    for (const guild of guilds) {
      const registered = await registerCommands(appId, guild, bot, this.options.discordFetch)
      if (!registered.ok) return registered
    }
    this.campaigns.withDb(id, (db) => put(db, DISCORD, JSON.stringify({ ...settings, app: { id: appId, publicKey } })))
    await this.sendReceipts(id)
    const receipts = this.campaigns.withDb(id, (db) => get(db, LAST_RECEIPTS))
    const told = receipts ? (JSON.parse(receipts) as LastNotice) : undefined
    if (told && !told.ok) return { ok: false, message: `The commands are on your server, but the inbox was not told the key: ${told.message}` }
    return {
      ok: true,
      message: `/board, /status and /spotrep are on your server. Last step: in the Developer Portal, General Information, paste ${inbox.url}/interactions as the Interactions Endpoint URL and save.`,
      view: this.view(id)!
    }
  }

  // After a Publish: one message to each team's channel listing what is new on its board. What has been told is
  // remembered only once Discord has it, so a failed post is tried again at the next Publish.
  private async announce(id: string, boards: TeamBoard[], url: string | undefined, now: Date): Promise<string | undefined> {
    const { settings, announced } = this.campaigns.withDb(id, (db) => ({ settings: this.discordOf(db), announced: JSON.parse(get(db, ANNOUNCED) ?? '{}') as Record<string, string[]> }))
    const told: string[] = []
    const failed: string[] = []
    for (const board of boards) {
      const team = String(board.team.id)
      const hook = settings.webhooks[team]
      if (!hook) continue
      const marks = boardMarks(board).map((m) => m.key)
      const before = announced[team]
      if (before === undefined) {
        announced[team] = marks
        continue
      }
      const lines = headlines(board, before, settings.off)
      if (lines.length > 0) {
        const sent = await postWebhook(hook, announcement(board.team.name, lines, url), this.options.discordFetch)
        if (!sent.ok) {
          failed.push(`${board.team.name} (${sent.message})`)
          continue
        }
        told.push(board.team.name)
      }
      announced[team] = marks
    }
    const message = [told.length > 0 ? `Posted to Discord for ${told.join(', ')}.` : '', failed.length > 0 ? `Could not post to Discord for ${failed.join('; ')}` : ''].filter(Boolean).join(' ')
    this.campaigns.withDb(id, (db) => {
      put(db, ANNOUNCED, JSON.stringify(announced))
      if (message) put(db, LAST_ANNOUNCE, JSON.stringify({ at: now.toISOString(), ok: failed.length === 0, message }))
    })
    return message || undefined
  }

  // Tells the inbox where receipts go: each code's lookup, its team's name and the team's webhook. Sent only when
  // that has changed since it was last sent.
  private async sendReceipts(id: string, now = new Date()): Promise<void> {
    const inbox = this.inboxOf(id)
    const view = this.view(id)
    if (!inbox || !view) return
    const { settings, codes, sent, publishedAt } = this.campaigns.withDb(id, (db) => ({ settings: this.discordOf(db), codes: this.codes(db), sent: get(db, RECEIPTS_SENT), publishedAt: get(db, PUBLISHED_AT) }))
    const receipts: ReceiptConfig = {}
    const lookups: Record<string, string> = {}
    for (const c of codes) {
      const person = view.people.find((p) => p.id === c.person)
      if (!person?.teamName || person.team === undefined) continue
      lookups[c.keys.lookup] = person.teamName
      const hook = settings.webhooks[String(person.team)]
      // The player's name goes with it, so the team's channel sees who sent what (never what it says).
      if (settings.receipts && hook) receipts[c.keys.lookup] = { team: person.teamName, hook, name: person.name }
    }
    const channels: Record<string, string> = {}
    for (const team of view.discord.teams) {
      const place = settings.places[String(team.id)]
      if (place && settings.webhooks[String(team.id)]) channels[place.channel] = team.name
    }
    // /me: each paired Discord account's line (name, team, roles and counts; nothing of any mission).
    const me = this.options.meLines?.(id) ?? {}
    const extra = { lookups, channels, me, ...(view.url ? { site: view.url } : {}), ...(publishedAt ? { publishedAt } : {}), ...(settings.app ? { discordKey: settings.app.publicKey } : {}) }
    const sorted = (o: Record<string, unknown>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b))
    const print = createHash('sha256')
      .update(inbox.url)
      .update(JSON.stringify([sorted(receipts), sorted(lookups), sorted(channels), sorted(me), extra.site ?? '', extra.publishedAt ?? '', extra.discordKey ?? '']))
      .digest('hex')
    if (print === sent) return
    const result = await configureInbox(inbox, receipts, this.options.inboxFetch, extra)
    const teams = new Set(Object.values(receipts).map((r) => r.team)).size
    const message = result.ok ? (teams === 0 ? 'The inbox posts no receipts.' : `The inbox posts receipts for ${teams} ${teams === 1 ? 'team' : 'teams'}.`) : result.message
    this.campaigns.withDb(id, (db) => {
      if (result.ok) put(db, RECEIPTS_SENT, print)
      put(db, LAST_RECEIPTS, JSON.stringify({ at: now.toISOString(), ok: result.ok, message }))
    })
  }

  // --- The setup wizard (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 3) ---------------------------------------------

  async setup(campaignId: unknown): Promise<SetupView | undefined> {
    if (!isCampaignId(campaignId)) return undefined
    const boards = this.status(campaignId)
    const view = this.view(campaignId)
    if (!boards || !view) return undefined
    const { level, seen, checks } = this.campaigns.withDb(campaignId, (db) => ({ level: get(db, LEVEL), seen: get(db, SEEN_BOARD), checks: get(db, CONNECTIONS) }))
    if (!SETUP_LEVELS.includes(level as SetupLevel)) return { steps: [], complete: false }
    return setupSteps({
      level: level as SetupLevel,
      boards,
      view,
      schedule: await this.schedule(),
      ...(checks ? { checks: JSON.parse(checks) as ConnectionChecks } : {}),
      ...(seen ? { seenAt: (JSON.parse(seen) as { at: string }).at } : {})
    })
  }

  async setSetupLevel(campaignId: unknown, level: unknown): Promise<SetupView | { ok: false; message: string }> {
    if (!isCampaignId(campaignId) || !this.isGm(campaignId)) return { ok: false, message: 'Player Access is set up in Dev mode.' }
    if (!SETUP_LEVELS.includes(level as SetupLevel)) return { ok: false, message: 'Choose Basic, Standard or Full.' }
    this.campaigns.withDb(campaignId, (db) => put(db, LEVEL, level as string))
    return (await this.setup(campaignId))!
  }

  // The Game Master saw the board on their phone, where no inbox is there to say so (Basic).
  async confirmSeen(campaignId: unknown, now = new Date()): Promise<SetupView | { ok: false; message: string }> {
    if (!isCampaignId(campaignId) || !this.isGm(campaignId)) return { ok: false, message: 'Player Access is set up in Dev mode.' }
    this.campaigns.withDb(campaignId, (db) => put(db, SEEN_BOARD, JSON.stringify({ at: now.toISOString(), by: 'the Game Master' })))
    return (await this.setup(campaignId))!
  }

  // --- Moving setup to another campaign (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 5.2) ---------------------------

  // The other campaigns whose setup this one could take over: those publishing, and not handed over already.
  setupSources(campaignId: unknown): SetupSource[] {
    if (!isCampaignId(campaignId)) return []
    return this.campaigns
      .list()
      .filter((c) => c.id !== campaignId && c.kind !== 'single')
      .flatMap((c) => {
        const found = this.campaigns.withDb(c.id, (db) => ({ repo: get(db, REPO), inbox: get(db, INBOX), handed: get(db, HANDED_OVER), discord: this.discordOf(db) }))
        if (!found.repo || found.handed) return []
        return [{ id: c.id, name: c.name, repo: found.repo, inbox: found.inbox !== undefined, channels: Object.keys(found.discord.webhooks).length, commands: found.discord.app !== undefined }]
      })
  }

  // Moves another campaign's Player Access to this one: its site (and the site's id, so Publish writes over it without
  // asking), its inbox (collected first, so nothing waiting is lost), each team's Discord channel (matched to this
  // campaign's teams by roster link, then by name), the slash commands, the level and automatic Publish. The other
  // campaign is marked as handed over and stops publishing and collecting. Codes do not move: each campaign has its
  // own; the next step is Send invites.
  async takeOver(campaignId: unknown, fromId: unknown, now = new Date()): Promise<TakeOverResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Player Access is set up in Dev mode.' }
    if (view.repo) return { ok: false, message: 'This campaign is set up already. Its own setup would be replaced; remove it first.' }
    const source = this.setupSources(id).find((s) => s.id === fromId)
    if (!source) return { ok: false, message: 'That campaign has no setup to move.' }
    const from = source.id

    // Anything players sent the old campaign is taken in there before its inbox moves.
    if (source.inbox) await this.collect(from, false, now)

    const old = this.campaigns.withDb(from, (db) => ({
      repo: get(db, REPO)!,
      siteId: get(db, SITE_ID),
      inbox: get(db, INBOX),
      discord: this.discordOf(db),
      level: get(db, LEVEL),
      auto: get(db, AUTO)
    }))
    const oldTeams = this.world.state(from)?.team ?? []
    const newTeams = (this.world.state(id)?.team ?? []).filter((t) => t.values.status === 'active')
    // Each old team's channel goes to the team here that is the same roster team, or has the same name.
    const webhooks: Record<string, string> = {}
    const places: DiscordSettings['places'] = {}
    const unmatched: string[] = []
    for (const [teamId, hook] of Object.entries(old.discord.webhooks)) {
      const was = oldTeams.find((t) => String(t.id) === teamId)
      const link = was?.values.rosterTeam
      const match = newTeams.find((t) => link && t.values.rosterTeam === link) ?? newTeams.find((t) => was && String(t.values.name).trim().toLowerCase() === String(was.values.name).trim().toLowerCase())
      if (!match) {
        unmatched.push(was ? String(was.values.name) : `team ${teamId}`)
        continue
      }
      webhooks[String(match.id)] = hook
      const place = old.discord.places[teamId]
      if (place) places[String(match.id)] = place
    }
    const campaign = this.campaigns.get(id)!
    this.campaigns.withDb(id, (db) => {
      put(db, REPO, old.repo)
      if (old.siteId) put(db, SITE_ID, old.siteId)
      if (old.inbox) put(db, INBOX, old.inbox)
      put(db, DISCORD, JSON.stringify({ ...old.discord, webhooks, places }))
      if (old.level) put(db, LEVEL, old.level)
      put(db, AUTO, old.auto === 'off' ? 'off' : 'on')
      for (const key of [RECEIPTS_SENT, ANNOUNCED, CONNECTIONS, PRINT]) db.prepare('DELETE FROM setting WHERE key = ?').run(key)
    })
    this.campaigns.withDb(from, (db) => {
      for (const key of [REPO, SITE_ID, INBOX, DISCORD, RECEIPTS_SENT, CONNECTIONS, PRINT]) db.prepare('DELETE FROM setting WHERE key = ?').run(key)
      put(db, AUTO, 'off')
      put(db, HANDED_OVER, JSON.stringify({ to: id, name: campaign.name, at: now.toISOString() }))
    })
    // The inbox is told this campaign's codes and channels (there are no codes yet: invites come next).
    await this.sendReceipts(id, now)
    const moved = [`the site (${old.repo})`, ...(old.inbox ? ['the inbox'] : []), ...(Object.keys(webhooks).length > 0 ? [`${Object.keys(webhooks).length} Discord ${Object.keys(webhooks).length === 1 ? 'channel' : 'channels'}`] : []), ...(old.discord.app ? ['the slash commands'] : [])]
    const message = `Moved from ${source.name}: ${moved.join(', ')}. ${source.name} no longer publishes. Next, send invites: players need codes for this campaign, and their old ones stop at its first Publish.${unmatched.length > 0 ? ` No team here for ${unmatched.join(', ')}: give it its channel under Discord.` : ''}`
    return { ok: true, message, view: this.view(id)!, unmatched }
  }

  // --- Invites (docs/ROSTER_PROPOSAL.md section 5.3) ----------------------------------------------------------------

  // Gives each player who can play (in an active team, active or wounded) a new code and sends it to them in a Discord
  // direct message: those without a code, or everyone with `everyone` (their old codes stop at the next Publish).
  // A player with no Discord account on the roster, or whom Discord will not let the bot message, is listed with their
  // invite to hand over by hand: the only time those codes are shown. Then the boards are published, so the new
  // codes work. No code is kept.
  // `who`: one person's record id, to send just them a new invite (Send invite on their row).
  async sendInvites(campaignId: unknown, everyone: unknown = false, now = new Date(), who?: unknown): Promise<InvitesResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    if (!this.isGm(id)) return { ok: false, message: 'Invites are sent in Dev mode.' }
    const teams = new Set(view.discord.teams.map((t) => t.id))
    const players = view.people.filter((p) => p.team !== undefined && teams.has(p.team) && ['active', 'wounded'].includes(p.status))
    if (who !== undefined) {
      const person = view.people.find((p) => p.id === who)
      if (!person) return { ok: false, message: 'That person is not in the task organization.' }
      if (!players.includes(person)) return { ok: false, message: `${person.name} is not in an active team, or cannot play (${person.status}).` }
    }
    const targets = who !== undefined ? players.filter((p) => p.id === who) : everyone === true ? players : players.filter((p) => p.issuedAt === undefined)
    if (targets.length === 0) return { ok: false, message: players.length === 0 ? 'No one in an active team can play yet.' : 'Everyone already has a code. Send new invites to everyone to replace them.' }

    const roster = this.options.roster?.()
    const state = this.world.state(id)
    const bot = this.options.discordBotStore?.load()
    const campaign = this.campaigns.get(id)!
    const patches = this.options.patches?.(id) ?? {}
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
      const issued = await this.issue(id, person.id, now)
      if (!issued.ok || !issued.code) {
        handOver.push({ name: person.name, reason: issued.ok ? 'no code was made' : issued.message, code: '', text: '' })
        continue
      }
      const text = inviteText({ campaign: campaign.name, ...(person.teamName ? { team: person.teamName } : {}), name: person.name, ...(view.url ? { url: view.url } : {}), code: issued.code })
      const memberId = state?.person.find((p) => p.id === person.id)?.values.member
      const member = roster?.members.find((m) => m.id === memberId)
      const keep = (reason: string) => handOver.push({ name: person.name, reason, code: issued.code!, text })
      if (!member) {
        keep('not linked to the roster yet: press Link to the roster under Task Organization, then send again')
        continue
      }
      if (!member.discordId) {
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
      const message = inviteText({ campaign: campaign.name, ...(person.teamName ? { team: person.teamName } : {}), name: person.name, ...(view.url ? { url: view.url } : {}), code: issued.code, discord: true })
      const png = person.team !== undefined ? patches[person.team] : undefined
      const picture = png && person.teamName ? { team: person.teamName, png } : undefined
      let dm = await sendDirect(bot, member.discordId, message, this.options.discordFetch, picture)
      if (!dm.ok && dm.gateway && (await connectOnce()).ok) dm = await sendDirect(bot, member.discordId, message, this.options.discordFetch, picture)
      if (dm.ok) sent.push(person.name)
      else keep(dm.message)
    }
    // The new codes work once the boards are published.
    let published = ''
    if (view.repo && this.options.tokenStore.has()) {
      const result = await this.send(id, { asGm: true, overwrite: false, now })
      published = result.ok ? ` Published, so the codes work within about ${CACHE_MINUTES} minutes.` : ` The boards could not be published (${result.message}); publish before the codes work.`
    } else published = ' Publish the boards before the codes work.'
    const message = `${sent.length > 0 ? `Sent ${sent.length} ${sent.length === 1 ? 'invite' : 'invites'} by Discord.` : 'No invite went by Discord.'}${handOver.length > 0 ? ` ${handOver.length} to hand over yourself (below).` : ''}${published}`
    return { ok: true, message, sent, handOver, view: this.view(id)! }
  }

  // Sets each team webhook's avatar to the team's patch (or takes it off), only where that has changed since it was last
  // set (players:avatars keeps a fingerprint per webhook and patch). Nothing is posted.
  async syncAvatars(id: string): Promise<void> {
    const { settings, done } = this.campaigns.withDb(id, (db) => ({ settings: this.discordOf(db), done: JSON.parse(get(db, AVATARS) ?? '{}') as Record<string, string> }))
    const hooks = Object.entries(settings.webhooks)
    if (hooks.length === 0) return
    const patches = this.options.patches?.(id) ?? {}
    let changed = false
    for (const [team, hook] of hooks) {
      const patch = patches[Number(team)] ?? null
      const print = createHash('sha256').update(hook).update(patch ?? '').digest('hex')
      if (done[team] === print) continue
      // No patch, and none set on this webhook before: leave its picture as the Game Master made it.
      if (patch === null && done[team] === undefined) {
        done[team] = print
        changed = true
        continue
      }
      const set = await setWebhookAvatar(hook, patch, this.options.discordFetch)
      if (set.ok) {
        done[team] = print
        changed = true
      }
    }
    if (changed) this.campaigns.withDb(id, (db) => put(db, AVATARS, JSON.stringify(done)))
  }

  // --- The Connections card (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 4) ------------------------------------------

  // The card as it stands: built from what the app keeps and the last outside checks. When those are an hour old or
  // missing, a check starts in the background and the card is drawn again when the window asks next.
  async connections(campaignId: unknown, now = new Date()): Promise<ConnectionsView | undefined> {
    if (!isCampaignId(campaignId)) return undefined
    const boards = this.status(campaignId)
    const view = this.view(campaignId)
    if (!boards || !view) return undefined
    const checks = this.campaigns.withDb(campaignId, (db) => {
      const text = get(db, CONNECTIONS)
      return text ? (JSON.parse(text) as ConnectionChecks) : undefined
    })
    if (boards.configured && (!checks || now.getTime() - Date.parse(checks.at) >= CHECK_MINUTES * 60_000) && !this.checking.has(campaignId)) void this.checkConnections(campaignId, now).catch(() => undefined)
    const lines = connectionLines({ now, boards, view, schedule: await this.schedule(), ...(checks ? { checks } : {}) })
    return { lines, ...(worstOf(lines) ? { worst: worstOf(lines)! } : {}), ...(checks ? { checkedAt: checks.at } : {}) }
  }

  // The outside checks: each reads only, and posts nothing anyone sees. A part that cannot be reached is left as it
  // was rather than turned red, since an unreachable service says nothing about the setup.
  async checkConnections(campaignId: unknown, now = new Date()): Promise<ConnectionsView | undefined> {
    if (!isCampaignId(campaignId) || !this.campaigns.get(campaignId)) return undefined
    const id = campaignId
    const running = this.checking.get(id)
    if (running) return running
    const work = (async () => {
      this.checked.set(id, now.getTime())
      const before = this.campaigns.withDb(id, (db) => {
        const text = get(db, CONNECTIONS)
        return text ? (JSON.parse(text) as ConnectionChecks) : undefined
      })
      const checks: ConnectionChecks = { at: now.toISOString() }
      const view = this.view(id)
      const token = this.options.tokenStore.load()
      if (view?.repo && token) {
        const pages = new GitHubPages(token, this.options.fetch)
        const siteId = this.campaigns.withDb(id, (db) => this.siteId(db))
        const check = await pages.check(view.repo, siteId)
        const expires = await pages.expiry()
        checks.github = !check.ok
          ? { ok: false, message: check.message }
          : check.hasBranch && check.ours === false
            ? { ok: false, message: `the site on ${view.repo} now holds another campaign's boards` }
            : { ok: true, message: 'GitHub takes the token', ...(expires ? { expires } : {}) }
      }
      const inbox = this.inboxOf(id)
      if (inbox) {
        checks.inbox = await inboxAnswers(inbox, this.options.inboxFetch)
        const cfToken = this.options.cfTokenStore?.load()
        const cf = cfToken ? await verifyCloudflareToken(cfToken, this.options.cfFetch) : undefined
        if (cf) checks.cloudflare = cf
        else if (before?.cloudflare) checks.cloudflare = before.cloudflare
      }
      const settings = this.campaigns.withDb(id, (db) => this.discordOf(db))
      const hooks = Object.entries(settings.webhooks)
      if (hooks.length > 0) {
        checks.webhooks = {}
        for (const [team, hook] of hooks) {
          const alive = await webhookAlive(hook, this.options.discordFetch)
          const kept = alive ?? before?.webhooks?.[team]
          if (kept) checks.webhooks[team] = kept
        }
      }
      const bot = this.options.discordBotStore?.load()
      if (settings.app && inbox && bot) {
        const guilds = [...new Set(Object.values(settings.places).map((p) => p.guild))]
        const health = await commandsHealth(settings.app.id, guilds, bot, `${inbox.url}/interactions`, this.options.discordFetch)
        const kept: CheckResult | undefined = health ?? before?.commands
        if (kept) checks.commands = kept
      }
      const scheduler = this.options.scheduler
      if (scheduler && (await scheduler.isOn())) {
        const details = await scheduler.details()
        if (details) checks.schedule = scheduleResult(details)
      }
      this.campaigns.withDb(id, (db) => put(db, CONNECTIONS, JSON.stringify(checks)))
      return this.connections(id, now)
    })()
    this.checking.set(id, work)
    try {
      return await work
    } finally {
      this.checking.delete(id)
    }
  }

  // --- Automatic Publish (proposal section 10.1) ---------------------------------------------------------------------

  // The fingerprint each campaign had at the last check, to wait until changes have stopped for a minute.
  private readonly seen = new Map<string, string>()
  private ticking = false
  // When each campaign's inbox was last collected, in this run of the app.
  private readonly collected = new Map<string, number>()
  // When each campaign's connections were last checked, in this run of the app, and the checks under way.
  private readonly checked = new Map<string, number>()
  private readonly checking = new Map<string, Promise<ConnectionsView | undefined>>()

  // Run once a minute while the app is open (src/main/index.ts, never the e2e runner). For every campaign set up to
  // publish, with automatic Publish on: publishes when what players would see has changed, has stayed the same
  // since the last check, and the last Publish was at least AUTO_GAP minutes ago, which keeps well inside GitHub's
  // limit of about ten Pages builds an hour. A gh-pages branch that is no longer this campaign's turns automatic
  // Publish off rather than being written over.
  async autoTick(now = new Date()): Promise<string[]> {
    return this.round(now, false)
  }

  // The scheduled run with the app closed (proposal section 10.2, `--scheduled` in src/main/index.ts): the inbox told
  // and collected, then a Publish wherever what players would see differs from the last Publish. It does not wait for
  // the changes to settle, since nothing is changing while the app is closed. It never runs an AI job: a player's
  // spot report is taken in as a proposal, which needs no model.
  async scheduledRun(now = new Date()): Promise<string[]> {
    return this.round(now, true)
  }

  async schedule(): Promise<ScheduleStatus> {
    const scheduler = this.options.scheduler
    return scheduler ? { available: true, on: await scheduler.isOn(), command: scheduler.commandLine() } : { available: false, on: false }
  }

  async setSchedule(campaignId: unknown, on: unknown): Promise<{ ok: true; message: string; schedule: ScheduleStatus } | { ok: false; message: string }> {
    if (!isCampaignId(campaignId) || !this.isGm(campaignId)) return { ok: false, message: 'The scheduled run is set in Dev mode.' }
    const scheduler = this.options.scheduler
    if (!scheduler) return { ok: false, message: 'Not available here.' }
    const result = await scheduler.set(on === true)
    return result.ok ? { ok: true, message: result.message, schedule: await this.schedule() } : result
  }

  private async round(now: Date, once: boolean): Promise<string[]> {
    if (this.ticking) return []
    this.ticking = true
    const published: string[] = []
    try {
      for (const campaign of this.campaigns.list()) {
        if (campaign.kind === 'single') continue
        const id = campaign.id
        // The Connections card's outside checks, every hour (and on the scheduled run).
        if (once || now.getTime() - (this.checked.get(id) ?? 0) >= CHECK_MINUTES * 60_000) await this.checkConnections(id, now).catch(() => undefined)
        // Each team channel's posts carry the team's patch, set again whenever the patch or the webhook changes.
        await this.syncAvatars(id).catch(() => undefined)
        // The inbox is told where receipts go whenever that changes (a code issued or revoked, a webhook changed).
        if (this.inboxOf(id)) await this.sendReceipts(id, now)
        // The inbox is collected every few minutes, whether or not automatic Publish is on.
        if (this.inboxOf(id) && (once || now.getTime() - (this.collected.get(id) ?? 0) >= COLLECT_MINUTES * 60_000)) {
          this.collected.set(id, now.getTime())
          await this.collect(id, false, now)
        }
        const state = this.campaigns.withDb(id, (db) => ({ on: this.autoOn(db), repo: get(db, REPO), print: get(db, PRINT), last: get(db, LAST) }))
        if (!state.on || !state.repo || !this.options.tokenStore.has()) continue
        const print = this.fingerprint(id)
        if (!print || print === state.print) {
          this.seen.delete(id)
          continue
        }
        if (!once && this.seen.get(id) !== print) {
          this.seen.set(id, print)
          continue
        }
        const lastAt = state.last ? Date.parse((JSON.parse(state.last) as LastPublish).at) : 0
        if (now.getTime() - lastAt < AUTO_GAP * 60_000) continue
        const result = await this.send(id, { asGm: false, overwrite: false, now })
        if (result.ok) {
          published.push(id)
          this.seen.delete(id)
        } else if (result.overwrite) {
          this.campaigns.withDb(id, (db) => put(db, AUTO, 'off'))
        }
      }
    } finally {
      this.ticking = false
    }
    return published
  }
}

export function registerPlayerAccessIpc(campaigns: CampaignStore, maps: MapStore, missions: MissionService, access: AccessService, options: PlayerAccessOptions): PlayerAccessService {
  const service = new PlayerAccessService(campaigns, maps, missions, (id) => access.modeOf(id) === 'dev', options)
  ipcMain.handle('players:view', (_e, id) => service.view(id))
  ipcMain.handle('players:issue', (_e, id, person) => service.issue(id, person))
  ipcMain.handle('players:revoke', (_e, id, person) => service.revoke(id, person))
  ipcMain.handle('players:preview', (_e, id) => service.build(id))
  ipcMain.handle('players:github', () => service.github())
  ipcMain.handle('players:setToken', (_e, id, token) => service.setToken(id, token))
  ipcMain.handle('players:setRepo', (_e, id, repo) => service.setRepo(id, repo))
  ipcMain.handle('players:check', (_e, id) => service.checkRepo(id))
  ipcMain.handle('players:publish', (_e, id, overwrite) => service.publish(id, overwrite === true))
  ipcMain.handle('players:status', (_e, id) => service.status(id))
  ipcMain.handle('players:setAuto', (_e, id, on) => service.setAuto(id, on))
  ipcMain.handle('players:cloudflare', () => service.cloudflare())
  ipcMain.handle('players:setCfToken', (_e, id, token) => service.setCloudflareToken(id, token))
  ipcMain.handle('players:setupInbox', (_e, id) => service.setupInbox(id))
  ipcMain.handle('players:collect', (_e, id) => service.collect(id))
  ipcMain.handle('players:setWebhook', (_e, id, team, url) => service.setWebhook(id, team, url))
  ipcMain.handle('players:testWebhook', (_e, id, team) => service.testWebhook(id, team))
  ipcMain.handle('players:postOrder', (_e, id, team) => service.postOrder(id, team))
  ipcMain.handle('players:setAnnounce', (_e, id, choice) => service.setAnnounce(id, choice))
  ipcMain.handle('players:debriefs', (_e, id, mission) => service.playerDebriefs(id, mission))
  ipcMain.handle('players:setupCommands', (_e, id, given) => service.setupCommands(id, given))
  ipcMain.handle('players:schedule', () => service.schedule())
  ipcMain.handle('players:setup', (_e, id) => service.setup(id))
  ipcMain.handle('players:setupSources', (_e, id) => service.setupSources(id))
  ipcMain.handle('players:takeOver', (_e, id, from) => service.takeOver(id, from))
  ipcMain.handle('players:setupLevel', (_e, id, level) => service.setSetupLevel(id, level))
  ipcMain.handle('players:confirmSeen', (_e, id) => service.confirmSeen(id))
  ipcMain.handle('players:sendInvites', (_e, id, everyone) => service.sendInvites(id, everyone === true))
  ipcMain.handle('players:sendInvite', (_e, id, person) => service.sendInvites(id, true, new Date(), person))
  ipcMain.handle('players:connections', (_e, id) => service.connections(id))
  ipcMain.handle('players:checkConnections', (_e, id) => service.checkConnections(id))
  ipcMain.handle('players:setSchedule', (_e, id, on) => service.setSchedule(id, on))
  return service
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
