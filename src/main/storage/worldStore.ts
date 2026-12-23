import type { DatabaseSync } from 'node:sqlite'
import {
  addNote,
  annotate,
  applyChange,
  applyCorrection,
  defaultTheater,
  emptyWorldData,
  isWorldTable,
  type Applied,
  type Change,
  type ChangeMeta,
  type StoredEvent,
  type ChangeCampaign,
  type WorldData,
  type WorldEvent,
  type WorldState,
  type WorldTable
} from '../../shared/world'
import { ENDED_TEXT } from '../../shared/ending'
import type { CampaignStore } from './campaignStore'
import { inTransaction } from './connections'

// The change service: the one door through which a campaign's world is written. The rules live in shared/world.ts;
// this class keeps the data in the campaign file. A change's record and its history event are written in the same
// transaction, so the history can never disagree with the state. A person uses it now; the AI's approved
// proposals will use it too.

export type ApplyResult = { ok: true; state: WorldState; event: WorldEvent } | { ok: false; message: string }

// `history` false reads only the newest event, all a change needs of it (the next event's ID): the whole history of a
// long campaign is far larger than its world.
function read(db: DatabaseSync, history = true): WorldData {
  const data = emptyWorldData()
  const records = db.prepare('SELECT tbl, id, data, created_at, updated_at FROM world_record ORDER BY id').all() as {
    tbl: string
    id: number
    data: string
    created_at: string
    updated_at: string
  }[]
  for (const row of records) {
    if (isWorldTable(row.tbl)) data.state[row.tbl].push({ id: row.id, values: JSON.parse(row.data), createdAt: row.created_at, updatedAt: row.updated_at })
  }
  for (const row of db.prepare('SELECT tbl, next FROM world_seq').all() as { tbl: string; next: number }[]) {
    if (isWorldTable(row.tbl)) data.next[row.tbl] = row.next
  }
  const events = db.prepare(history ? 'SELECT * FROM event ORDER BY id' : 'SELECT * FROM event ORDER BY id DESC LIMIT 1').all() as {
    id: number
    at: string
    cycle: number
    kind: StoredEvent['kind']
    actor: StoredEvent['actor']
    tbl: WorldTable | 'campaign'
    record_id: number
    scope: StoredEvent['scope']
    summary: string
    reason: string
    before: string | null
    after: string | null
    corrects: number | null
  }[]
  data.events = events.map((r) => ({
    id: r.id,
    at: r.at,
    cycle: r.cycle,
    kind: r.kind,
    actor: r.actor,
    table: r.tbl,
    recordId: r.record_id,
    scope: r.scope,
    summary: r.summary,
    reason: r.reason,
    before: r.before === null ? null : JSON.parse(r.before),
    after: r.after === null ? null : JSON.parse(r.after),
    corrects: r.corrects
  }))
  return data
}

// Writes what one applied change produced: the record as it now stands, the next free ID and the new event.
function write(db: DatabaseSync, { data, event, record }: Applied): void {
  if (event.table === 'campaign') {
    // A note about the campaign: there is no record to write.
  } else if (record) {
    db.prepare(
      `INSERT INTO world_record (tbl, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (tbl, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(event.table, record.id, JSON.stringify(record.values), record.createdAt, record.updatedAt)
  } else {
    db.prepare('DELETE FROM world_record WHERE tbl = ? AND id = ?').run(event.table, event.recordId)
  }
  const next = event.table === 'campaign' ? undefined : data.next[event.table]
  if (next !== undefined) db.prepare('INSERT INTO world_seq (tbl, next) VALUES (?, ?) ON CONFLICT (tbl) DO UPDATE SET next = excluded.next').run(event.table, next)
  db.prepare(
    `INSERT INTO event (id, at, cycle, kind, actor, tbl, record_id, scope, summary, reason, before, after, corrects)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    event.id,
    event.at,
    event.cycle,
    event.kind,
    event.actor,
    event.table,
    event.recordId,
    event.scope,
    event.summary,
    event.reason,
    event.before && JSON.stringify(event.before),
    event.after && JSON.stringify(event.after),
    event.corrects
  )
}

export class WorldStore {
  // `whenEnded`: for the roster, whose names and links are kept right in every campaign, ended ones too.
  constructor(
    private readonly campaigns: CampaignStore,
    private readonly options: { whenEnded?: boolean } = {}
  ) {}

  // Runs one step against the campaign's world inside a transaction and stores what it produced.
  private run(campaignId: string, now: Date, history: boolean, step?: (data: WorldData, campaign: ChangeCampaign) => Applied): { data: WorldData; event?: StoredEvent } | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    return this.campaigns.withDb(campaignId, (db) =>
      inTransaction(db, () => {
        let data = read(db, history)
        const first = defaultTheater(data, campaign, now)
        if (first) {
          write(db, first)
          data = first.data
        }
        const applied = step?.(data, campaign)
        if (applied) write(db, applied)
        return { data: applied?.data ?? data, event: applied?.event }
      })
    )
  }

  private result(campaignId: string, now: Date, history: boolean, step: (data: WorldData, campaign: ChangeCampaign) => Applied): ApplyResult {
    try {
      const done = this.run(campaignId, now, history, step)
      if (!done?.event) return { ok: false, message: 'That campaign was not found.' }
      // The newest event: nothing can have corrected it, or come after what it was built on, yet.
      return { ok: true, state: done.data.state, event: { ...done.event, correctedBy: null, needsReview: false } }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }

  // The world with its history and ID counters, for trying a change without keeping it.
  data(campaignId: string, now = new Date()): WorldData | undefined {
    return this.run(campaignId, now, true)?.data
  }

  // The campaign's world as it stands.
  state(campaignId: string, now = new Date()): WorldState | undefined {
    return this.run(campaignId, now, false)?.data.state
  }

  // The full history, oldest first.
  events(campaignId: string, now = new Date()): WorldEvent[] {
    return annotate(this.run(campaignId, now, true)?.data.events ?? [])
  }

  // Refused once the campaign has ended (shared/ending.ts). A correction is not: it puts right what is already there.
  apply(campaignId: string, change: Change, meta: ChangeMeta, now = new Date()): ApplyResult {
    if (!this.options.whenEnded && this.campaigns.get(campaignId)?.ended) return { ok: false, message: ENDED_TEXT }
    return this.result(campaignId, now, false, (data, campaign) => applyChange(data, campaign, change, meta, now))
  }

  // Records something that happened to the campaign as a whole, such as a mission issued or time advanced.
  note(campaignId: string, summary: string, meta: ChangeMeta, now = new Date()): void {
    this.run(campaignId, now, false, (data, campaign) => addNote(data, campaign.cycle, summary, meta, now))
  }

  correct(campaignId: string, eventId: number, meta: ChangeMeta, now = new Date()): ApplyResult {
    return this.result(campaignId, now, true, (data, campaign) => applyCorrection(data, campaign, eventId, meta, now))
  }
}
