import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { ipcMain } from 'electron'
import { teamBoards } from '../shared/board'
import { DEFAULT_ITERATIONS, deriveKeys, newCode, newSalt, sealSite, toBase64, type PlayerKeys, type SitePlayer } from '../shared/boardCrypto'
import { isCampaignId } from '../shared/campaign'
import type { BoardsStatus, GitHubStatus, LastPublish, PlayerAccessResult, PlayerAccessView, PreviewSiteResult, PublishResult } from '../shared/playerAccess'
import { nameOf } from '../shared/world'
import type { AccessService } from './access'
import type { KeyStore } from './ai/keyStore'
import { boardSources } from './board'
import { cleanRepo, GitHubPages, siteUrl, type Fetch, type SiteFile } from './github'
import type { MissionService } from './missionService'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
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
}

export class PlayerAccessService {
  private readonly world: WorldStore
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
    this.iterations = options.iterations ?? DEFAULT_ITERATIONS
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
    const sources = boardSources(this.campaigns, this.maps, this.missions, id)
    if (!sources) return undefined
    const { salt, iterations, codes } = this.campaigns.withDb(id, (db) => ({ ...this.secret(db), codes: this.codes(db) }))
    const publishedAt = now.toISOString()
    const boards = teamBoards(sources, { version, publishedAt })
    // A code opens the board of the team its person is in now.
    const players: SitePlayer[] = codes.flatMap((c) => {
      const team = view.people.find((p) => p.id === c.person)?.team
      return team === undefined ? [] : [{ team, keys: c.keys }]
    })
    return { site: await sealSite(boards, players, { salt, iterations, version, publishedAt }), codes: codes.length }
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
    this.campaigns.withDb(id, (db) => put(db, REPO, clean))
    return { ok: true, view: this.view(id)! }
  }

  private ready(campaignId: unknown, asGm: boolean): { id: string; view: PlayerAccessView; repo: string; pages: GitHubPages; siteId: string } | { message: string } {
    const view = this.view(campaignId)
    if (!view) return { message: 'That campaign was not found.' }
    const id = campaignId as string
    if (asGm && !this.isGm(id)) return { message: 'Publishing is done in Dev mode.' }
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
    const sources = view && boardSources(this.campaigns, this.maps, this.missions, id)
    if (!view || !sources) return undefined
    const hash = createHash('sha256')
    hash.update(JSON.stringify(teamBoards(sources, { version: 0, publishedAt: '' })))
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
          if (print) put(db, PRINT, print)
        }
        put(db, LAST, JSON.stringify({ at: now.toISOString(), ok, message, repo, ...(ok ? { version } : {}), ...(asGm ? {} : { automatic: true }) }))
      })
    if (!result.ok) {
      if (!result.overwrite || !asGm) record(false, result.message)
      return { ok: false, message: result.message, ...(result.overwrite ? { overwrite: true } : {}) }
    }
    const message = `Published version ${version}: ${sealed.site.boards} ${sealed.site.boards === 1 ? 'board' : 'boards'} for ${sealed.site.players} ${sealed.site.players === 1 ? 'player' : 'players'}, ${result.uploaded} of ${result.files} files sent. Players see it within about ${CACHE_MINUTES} minutes, as GitHub keeps each file that long.`
    record(true, message)
    return { ok: true, message, view: this.view(id)! }
  }

  // --- Automatic Publish (proposal section 10.1) ---------------------------------------------------------------------

  // The fingerprint each campaign had at the last check, to wait until changes have stopped for a minute.
  private readonly seen = new Map<string, string>()
  private ticking = false

  // Run once a minute while the app is open (src/main/index.ts, never the e2e runner). For every campaign set up to
  // publish, with automatic Publish on: publishes when what players would see has changed, has stayed the same
  // since the last check, and the last Publish was at least AUTO_GAP minutes ago, which keeps well inside GitHub's
  // limit of about ten Pages builds an hour. A gh-pages branch that is no longer this campaign's turns automatic
  // Publish off rather than being written over.
  async autoTick(now = new Date()): Promise<string[]> {
    if (this.ticking) return []
    this.ticking = true
    const published: string[] = []
    try {
      for (const campaign of this.campaigns.list()) {
        if (campaign.kind === 'single') continue
        const id = campaign.id
        const state = this.campaigns.withDb(id, (db) => ({ on: this.autoOn(db), repo: get(db, REPO), print: get(db, PRINT), last: get(db, LAST) }))
        if (!state.on || !state.repo || !this.options.tokenStore.has()) continue
        const print = this.fingerprint(id)
        if (!print || print === state.print) {
          this.seen.delete(id)
          continue
        }
        if (this.seen.get(id) !== print) {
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
  return service
}
