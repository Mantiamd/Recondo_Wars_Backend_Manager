import type { DatabaseSync } from 'node:sqlite'
import { ipcMain } from 'electron'
import { teamBoards } from '../shared/board'
import { DEFAULT_ITERATIONS, deriveKeys, newCode, newSalt, sealSite, type PlayerKeys, type SitePlayer } from '../shared/boardCrypto'
import { isCampaignId } from '../shared/campaign'
import type { PlayerAccessResult, PlayerAccessView, PreviewSiteResult } from '../shared/playerAccess'
import { nameOf } from '../shared/world'
import type { AccessService } from './access'
import { boardSources } from './board'
import type { MissionService } from './missionService'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import { WorldStore } from './storage/worldStore'

// Player codes and the boards they open (docs/PLAYER_ACCESS_PROPOSAL.md sections 3 to 5). Kept in the campaign
// file's setting table, which never leaves the Game Master's PC unless the whole campaign is handed over:
//   players:salt        the campaign's salt for every code
//   players:iterations  PBKDF2 rounds, fixed when the salt is made
//   players:codes       per person: the keys derived from their code (never the code) and when it was issued
//   players:version     how many times the boards have been published
// A code is shown once, when it is issued, and cannot be read back. Issuing again replaces it; revoking removes it,
// and the next Publish leaves the person out with a new key for the team.

interface StoredCode {
  person: number
  keys: PlayerKeys
  issuedAt: string
}

const SALT = 'players:salt'
const ITERATIONS = 'players:iterations'
const CODES = 'players:codes'
const VERSION = 'players:version'

const get = (db: DatabaseSync, key: string): string | undefined => (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value
const put = (db: DatabaseSync, key: string, value: string): void => {
  db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
}

export class PlayerAccessService {
  private readonly world: WorldStore

  constructor(
    private readonly campaigns: CampaignStore,
    private readonly maps: Pick<MapStore, 'get'>,
    private readonly missions: Pick<MissionService, 'operations'>,
    // Whether the campaign is open in Dev mode: only the Game Master issues or revokes a code.
    private readonly isGm: (campaignId: string) => boolean,
    private readonly iterations = DEFAULT_ITERATIONS
  ) {
    this.world = new WorldStore(campaigns)
  }

  private codes(db: DatabaseSync): StoredCode[] {
    const text = get(db, CODES)
    return text ? (JSON.parse(text) as StoredCode[]) : []
  }

  // The campaign's salt and rounds, made the first time a code is issued.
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

  view(campaignId: unknown): PlayerAccessView | undefined {
    if (!isCampaignId(campaignId) || !this.campaigns.get(campaignId)) return undefined
    const state = this.world.state(campaignId)
    if (!state) return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      const codes = this.codes(db)
      return {
        version: Number(get(db, VERSION) ?? 0),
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

  // Every active team's board, encrypted for the people who hold a code, as a Publish would make it. `version` is
  // the number the site would carry; a preview does not count as a Publish.
  async build(campaignId: unknown, now = new Date()): Promise<PreviewSiteResult> {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    const sources = boardSources(this.campaigns, this.maps, this.missions, id)
    if (!sources) return { ok: false, message: 'That campaign was not found.' }
    const { salt, iterations, codes } = this.campaigns.withDb(id, (db) => ({ ...this.secret(db), codes: this.codes(db) }))
    if (codes.length === 0) return { ok: false, message: 'No one has a code yet. Issue one first.' }
    const version = view.version + 1
    const publishedAt = now.toISOString()
    const boards = teamBoards(sources, { version, publishedAt })
    // A code opens the board of the team its person is in now.
    const players: SitePlayer[] = codes.flatMap((c) => {
      const team = view.people.find((p) => p.id === c.person)?.team
      return team === undefined ? [] : [{ team, keys: c.keys }]
    })
    const site = await sealSite(boards, players, { salt, iterations, version, publishedAt })
    return { ok: true, ...site }
  }
}

export function registerPlayerAccessIpc(campaigns: CampaignStore, maps: MapStore, missions: MissionService, access: AccessService): PlayerAccessService {
  const service = new PlayerAccessService(campaigns, maps, missions, (id) => access.modeOf(id) === 'dev')
  ipcMain.handle('players:view', (_e, id) => service.view(id))
  ipcMain.handle('players:issue', (_e, id, person) => service.issue(id, person))
  ipcMain.handle('players:revoke', (_e, id, person) => service.revoke(id, person))
  ipcMain.handle('players:preview', (_e, id) => service.build(id))
  return service
}
