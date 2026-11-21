import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MissionResult, MissionView } from '../shared/api'
import type { CampaignSummary } from '../shared/campaign'
import {
  advanceGameTime,
  buildImport,
  campaignIdProblem,
  checkImport,
  cleanBrief,
  cleanDebrief,
  cleanMission,
  emptyMission,
  formatGameTime,
  missionFileCampaignId,
  resultRows,
  type Mission,
  type MissionContext,
  type ResultRow
} from '../shared/mission'
import { checkExport, readExport } from '../shared/rw2/exportDocument'
import { readImport, writeImport } from '../shared/rw2/importDocument'
import { hasErrors, type Issue } from '../shared/rw2/issues'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import type { WorldStore } from './storage/worldStore'

// The manual loop, one cycle at a time: build a mission, write rw_import.txt, take the pasted export, debrief,
// close the cycle and move the clock. The rules are in shared/mission.ts; this class keeps the mission in the
// campaign file and is the only code that writes rw_import.txt. Changes to the world (casualties, what happened to
// the enemy) go through the change service like every other change.

// The outside world this service touches, so tests can stand in for the disk.
export interface MissionIo {
  // Why this folder cannot take an rw_import.txt, or undefined when it can.
  folderProblem(folder: string): string | undefined
  // The text of the folder's mission.sqm, or undefined when it cannot be read. Only ever read.
  readMissionFile(folder: string): string | undefined
  // Writes rw_import.txt into the folder. Throws when it cannot.
  writeImport(folder: string, text: string): void
  // Copies the campaign file aside before a step that changes a lot, so a bad cycle can be rolled back by hand.
  snapshot(campaignFile: string, label: string): void
}

const folderKey = (map: string) => `missionFolder:${map.toLowerCase()}`
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const fail = (message: string): MissionResult => ({ ok: false, message })

interface Row {
  cycle: number
  status: Mission['status']
  data: string
}

export class MissionService {
  constructor(
    private readonly campaigns: CampaignStore,
    private readonly world: WorldStore,
    private readonly maps: MapStore,
    private readonly io: MissionIo
  ) {}

  private setting(db: DatabaseSync, key: string): string | undefined {
    return (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value
  }

  // The mission in hand: the newest one that is not finished, or a fresh draft for the next cycle.
  private load(db: DatabaseSync, campaign: CampaignSummary): Mission {
    const row = db.prepare("SELECT cycle, status, data FROM mission WHERE status NOT IN ('closed', 'void') ORDER BY cycle DESC LIMIT 1").get() as Row | undefined
    if (row) return { ...(JSON.parse(row.data) as Mission), cycle: row.cycle, status: row.status }
    return emptyMission(campaign.cycle + 1, campaign.maps[0] ?? '')
  }

  private store(db: DatabaseSync, mission: Mission, now: Date): void {
    const stamp = now.toISOString()
    db.prepare(
      `INSERT INTO mission (cycle, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (cycle) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`
    ).run(mission.cycle, mission.status, JSON.stringify(mission), stamp, stamp)
  }

  private context(campaign: CampaignSummary): MissionContext {
    const worldSizes: Record<string, number> = {}
    for (const map of campaign.maps) {
      const size = this.maps.get(map)?.worldSize
      if (size !== undefined) worldSizes[map] = size
    }
    return { campaign, assets: this.campaigns.assets(campaign.id)!, worldSizes, profileId: campaign.profileId }
  }

  // Compares the Campaign ID on the mission's RW Core module with this campaign's.
  private campaignIdProblem(folder: string | undefined, campaignId: string): string | undefined {
    if (folder === undefined || this.io.folderProblem(folder)) return undefined
    const text = this.io.readMissionFile(folder)
    return text === undefined ? undefined : campaignIdProblem(missionFileCampaignId(text), campaignId)
  }

  private results(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): { rows: ResultRow[]; pastedAt?: string; pastes: number } {
    const exports = db.prepare("SELECT at, text FROM exchange_log WHERE cycle = ? AND direction = 'export' ORDER BY id").all(mission.cycle) as { at: string; text: string }[]
    const latest = exports[exports.length - 1]
    const doc = latest && readExport(latest.text).doc
    if (!doc) return { rows: [], pastes: exports.length }
    const rows = resultRows(mission, doc, this.world.state(campaign.id))
    return { rows, pastedAt: latest.at, pastes: exports.length }
  }

  private viewOf(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): MissionView {
    const issues = mission.status === 'draft' ? checkImport(mission, this.context(campaign)) : []
    const folder = this.setting(db, folderKey(mission.map))
    const { rows, pastedAt, pastes } = this.results(db, campaign, mission)
    return {
      campaign,
      mission,
      issues,
      folder,
      folderProblem: folder === undefined ? undefined : this.io.folderProblem(folder),
      campaignIdProblem: this.campaignIdProblem(folder, campaign.id),
      results: rows,
      resultsPastedAt: pastedAt,
      pastes
    }
  }

  // The newest mission that has a pasted export, with its results, whether or not its cycle is closed.
  latestResults(campaignId: string): { mission: Mission; rows: ResultRow[] } | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      const row = db
        .prepare("SELECT m.cycle, m.status, m.data FROM mission m WHERE EXISTS (SELECT 1 FROM exchange_log e WHERE e.cycle = m.cycle AND e.direction = 'export') ORDER BY m.cycle DESC LIMIT 1")
        .get() as Row | undefined
      if (!row) return undefined
      const mission: Mission = { ...(JSON.parse(row.data) as Mission), cycle: row.cycle, status: row.status }
      return { mission, rows: this.results(db, campaign, mission).rows }
    })
  }

  view(campaignId: string): MissionView | undefined {
    const campaign = this.campaigns.get(campaignId)
    return campaign && this.campaigns.withDb(campaignId, (db) => this.viewOf(db, campaign, this.load(db, campaign)))
  }

  // Runs one step on the mission in hand and returns the new view, or the reason it was refused.
  private step(campaignId: string, fn: (db: DatabaseSync, campaign: CampaignSummary, mission: Mission) => string | void): MissionResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    try {
      const refused = this.campaigns.withDb(campaignId, (db) => {
        db.exec('BEGIN')
        try {
          const problem = fn(db, campaign, this.load(db, campaign))
          db.exec(problem ? 'ROLLBACK' : 'COMMIT')
          return problem
        } catch (e) {
          db.exec('ROLLBACK')
          throw e
        }
      })
      if (refused) return fail(refused)
      return { ok: true, ...this.view(campaignId)! }
    } catch (e) {
      return fail((e as Error).message)
    }
  }

  saveDraft(campaignId: string, input: unknown, now = new Date()): MissionResult {
    return this.step(campaignId, (db, _campaign, current) => {
      if (current.status !== 'draft') return 'This mission has been issued. Take it back to a draft before changing it.'
      const mission = cleanMission(input, current.cycle)
      if (!mission) return 'The mission could not be read.'
      this.store(db, mission, now)
    })
  }

  setFolder(campaignId: string, map: string, folder: string): MissionResult {
    return this.step(campaignId, (db, campaign) => {
      if (!campaign.maps.some((m) => m.toLowerCase() === map.toLowerCase())) return 'That map is not part of this campaign.'
      const problem = this.io.folderProblem(folder)
      if (problem) return problem
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(folderKey(map), folder)
    })
  }

  // Checks the draft, writes rw_import.txt into the mission folder and puts the mission in play. Nothing is
  // recorded unless the file was written.
  issue(campaignId: string, now = new Date()): MissionResult {
    const file = this.campaigns.fileFor(campaignId)
    let issued: Mission | undefined
    const result = this.step(campaignId, (db, campaign, mission) => {
      if (mission.status !== 'draft') return 'This mission has already been issued.'
      const issues: Issue[] = checkImport(mission, this.context(campaign))
      if (hasErrors(issues)) return `The mission has problems to fix first: ${issues.find((i) => i.level === 'error')!.message}`
      const folder = this.setting(db, folderKey(mission.map))
      if (!folder) return 'Choose the mission folder for this map first.'
      const folderProblem = this.io.folderProblem(folder)
      if (folderProblem) return folderProblem

      const text = writeImport(buildImport(campaign.id, mission))
      // The text must read back as what was meant, or it is not written.
      const back = readImport(text)
      if (!back.doc || hasErrors(back.issues) || back.doc.instructions.length !== mission.instructions.length) return 'The file did not read back correctly, so it was not written.'

      if (file) this.io.snapshot(file, `cycle-${mission.cycle}-before-issue`)
      this.io.writeImport(folder, text)
      issued = { ...mission, status: 'issued', issuedAt: now.toISOString() }
      this.store(db, issued, now)
      db.prepare('UPDATE campaign SET cycle = ?').run(mission.cycle)
      db.prepare("INSERT INTO exchange_log (cycle, direction, at, sha256, text, note) VALUES (?, 'import', ?, ?, ?, ?)").run(mission.cycle, now.toISOString(), sha(text), text, folder)
    })
    if (result.ok && issued) {
      // Each world entity remembers the ID it went into the mission under, so its results can find it again.
      for (const ins of issued.instructions) {
        if (ins.entity !== null) this.world.apply(campaignId, { op: 'update', table: 'entity', id: ins.entity, values: { instructionId: ins.id } }, { actor: 'app', reason: `Put into the mission for cycle ${issued.cycle}.` }, now)
      }
      this.world.note(campaignId, `Mission for cycle ${issued.cycle} issued: ${issued.instructions.length} instructions written to rw_import.txt for ${issued.map}.`, { actor: 'human' }, now)
      return { ok: true, ...this.view(campaignId)! }
    }
    return result
  }

  // Keeps the mission brief with the mission in hand, whatever step it is at. Clearing it is passing undefined.
  setBrief(campaignId: string, input: unknown, now = new Date()): MissionResult {
    const brief = input === undefined || input === null ? undefined : cleanBrief(input)
    if (input !== undefined && input !== null && !brief) return fail('The brief could not be read.')
    return this.step(campaignId, (db, _campaign, mission) => {
      const { brief: _old, ...rest } = mission
      this.store(db, brief ? { ...rest, brief } : rest, now)
    })
  }

  // Takes an issued mission back to a draft so it can be changed and written again, as long as no results are in.
  reopen(campaignId: string, now = new Date()): MissionResult {
    return this.step(campaignId, (db, _campaign, mission) => {
      if (mission.status !== 'issued') return 'Only a mission that is in play with no results yet can go back to a draft.'
      this.store(db, { ...mission, status: 'draft' }, now)
    })
  }

  // Takes the text pasted from the #rwexport window. A later paste for the same cycle replaces the earlier one;
  // every paste is kept in the exchange log.
  acceptExport(campaignId: string, text: unknown, now = new Date()): MissionResult {
    if (typeof text !== 'string' || text.trim() === '') return fail('Paste the text from the #rwexport window first.')
    if (text.length > 10 * 1024 * 1024) return fail('This text is too large to be an export.')
    const trimmed = text.trim()
    let message = ''
    const result = this.step(campaignId, (db, campaign, mission) => {
      if (mission.status !== 'issued' && mission.status !== 'results') return 'There is no mission in play to take results for.'
      const { doc, issues } = readExport(trimmed)
      if (!doc) return issues[0]?.message ?? 'This is not #rwexport text.'
      const check = checkExport(doc, { campaignId: campaign.id, map: mission.map, cycle: mission.cycle, instructionIds: mission.instructions.map((i) => i.id) })
      const all = [...issues, ...check.issues]
      if (hasErrors(all)) return all.find((i) => i.level === 'error')!.message
      const hash = sha(trimmed)
      const last = db.prepare("SELECT sha256 FROM exchange_log WHERE cycle = ? AND direction = 'export' ORDER BY id DESC LIMIT 1").get(mission.cycle) as { sha256: string } | undefined
      if (last?.sha256 === hash) return 'This is the same export that is already saved.'
      db.prepare("INSERT INTO exchange_log (cycle, direction, at, sha256, text, note) VALUES (?, 'export', ?, ?, ?, ?)").run(
        mission.cycle,
        now.toISOString(),
        hash,
        trimmed,
        all.map((i) => i.message).join(' ')
      )
      this.store(db, { ...mission, status: 'results', resultsAt: now.toISOString() }, now)
      message = last ? 'This export replaces the one pasted earlier for this cycle.' : ''
    })
    return result.ok && message ? { ...result, message } : result
  }

  // The debrief: records what happened to people and to the enemy, closes the cycle and moves the clock.
  close(campaignId: string, input: unknown, now = new Date()): MissionResult {
    const debrief = cleanDebrief(input)
    if (!debrief) return fail('The debrief could not be read.')
    const before = this.view(campaignId)
    if (!before) return fail('That campaign was not found.')
    const { mission, campaign } = before
    if (mission.status !== 'results' && mission.status !== 'issued') return fail('There is no mission in play to debrief.')

    const file = this.campaigns.fileFor(campaignId)
    if (file) this.io.snapshot(file, `cycle-${mission.cycle}-before-debrief`)
    const reason = `Debrief, cycle ${mission.cycle}.`
    for (const person of debrief.people) {
      const values: Record<string, unknown> = { status: person.status }
      if (person.notes !== undefined) values.notes = person.notes
      const applied = this.world.apply(campaignId, { op: 'update', table: 'person', id: person.id, values }, { actor: 'human', reason }, now)
      if (!applied.ok) return fail(`The debrief stopped at a person: ${applied.message}`)
    }
    for (const entity of debrief.entities) {
      const { id, ...values } = entity
      const applied = this.world.apply(campaignId, { op: 'update', table: 'entity', id, values }, { actor: 'human', reason }, now)
      if (!applied.ok) return fail(`The debrief stopped at a world entity: ${applied.message}`)
    }

    const gameTime = advanceGameTime(campaign.gameTime, debrief.hours)
    const result = this.step(campaignId, (db, _campaign, current) => {
      this.store(db, { ...current, status: 'closed', notes: debrief.notes, closedAt: now.toISOString() }, now)
      db.prepare('UPDATE campaign SET game_time = ?').run(gameTime)
    })
    if (result.ok) {
      this.world.note(campaignId, `Cycle ${mission.cycle} closed. ${debrief.hours} hours pass; it is now ${formatGameTime(gameTime)}.`, { actor: 'human', reason: debrief.notes }, now)
      return { ok: true, ...this.view(campaignId)! }
    }
    return result
  }

  // Abandons the mission in hand: nothing in the world changes and the clock does not move.
  voidMission(campaignId: string, reason: unknown, now = new Date()): MissionResult {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 500) : ''
    let cycle = 0
    const result = this.step(campaignId, (db, _campaign, mission) => {
      if (mission.status === 'draft') return 'A draft is not in play. Change it or clear its instructions instead.'
      cycle = mission.cycle
      this.store(db, { ...mission, status: 'void', notes: why, closedAt: now.toISOString() }, now)
    })
    if (result.ok) {
      this.world.note(campaignId, `Mission for cycle ${cycle} abandoned. The world is left as it was.`, { actor: 'human', reason: why }, now)
      return { ok: true, ...this.view(campaignId)! }
    }
    return result
  }
}
