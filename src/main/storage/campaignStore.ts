import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isAggressorId } from '../../shared/aggressors'
import { isCampaignId, makeCampaignId, type CampaignSummary, type NewCampaign } from '../../shared/campaign'
import { isProfileId } from '../../shared/profiles'

// One SQLite file per campaign (<id>.sqlite in the campaigns folder), so a campaign can be copied, backed up or
// deleted as a single file. node:sqlite ships with Electron's Node, so there is no native module to rebuild.
//
// Schema versions are tracked with PRAGMA user_version; add a step to MIGRATIONS for every change and never edit
// a step that has shipped.
const MIGRATIONS: string[] = [
  // 1: the campaign record.
  `CREATE TABLE campaign (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     profile_id TEXT NOT NULL,
     cycle INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     last_opened_at TEXT NOT NULL
   )`,
  // 2: Aggressor profile and the AO's maps. Campaigns from version 1 default to NVA and no maps.
  `ALTER TABLE campaign ADD COLUMN aggressor_id TEXT NOT NULL DEFAULT 'nva';
   CREATE TABLE campaign_map (
     world_name TEXT PRIMARY KEY COLLATE NOCASE,
     position INTEGER NOT NULL
   )`,
  // 3: the briefing officer's intel reports and leads / taskings (decision D17).
  `CREATE TABLE intel_report (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     cycle INTEGER NOT NULL,
     source TEXT NOT NULL,
     reliability TEXT NOT NULL,
     credibility INTEGER NOT NULL,
     map TEXT,
     grid TEXT,
     subject TEXT NOT NULL,
     body TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE TABLE mission_item (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL,
     cycle INTEGER NOT NULL,
     mission_type TEXT NOT NULL,
     target TEXT NOT NULL,
     map TEXT,
     grid TEXT,
     summary TEXT NOT NULL,
     expires_cycle INTEGER,
     status TEXT NOT NULL,
     response TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`
]

interface CampaignRow {
  id: string
  name: string
  profile_id: string
  aggressor_id: string
  cycle: number
  created_at: string
  last_opened_at: string
}

export function schemaVersion(): number {
  return MIGRATIONS.length
}

function migrate(db: DatabaseSync): void {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version > MIGRATIONS.length) throw new Error('This campaign was saved by a newer version of the app.')
  for (let step = version; step < MIGRATIONS.length; step++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[step]!)
      db.exec(`PRAGMA user_version = ${step + 1}`)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
}

function readSummary(db: DatabaseSync): CampaignSummary | undefined {
  const row = db.prepare('SELECT * FROM campaign LIMIT 1').get() as CampaignRow | undefined
  if (!row || !isProfileId(row.profile_id) || !isAggressorId(row.aggressor_id)) return undefined
  const maps = (db.prepare('SELECT world_name FROM campaign_map ORDER BY position').all() as { world_name: string }[]).map(
    (m) => m.world_name
  )
  return {
    id: row.id,
    name: row.name,
    profileId: row.profile_id,
    aggressorId: row.aggressor_id,
    maps,
    cycle: row.cycle,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at
  }
}

export class CampaignStore {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  private file(id: string): string {
    if (!isCampaignId(id)) throw new Error(`Invalid campaign ID '${id}'`)
    return join(this.dir, `${id}.sqlite`)
  }

  // Opens the campaign file (upgrading its schema first) for the duration of fn.
  withDb<T>(id: string, fn: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(this.file(id))
    try {
      migrate(db)
      return fn(db)
    } finally {
      db.close()
    }
  }

  // Newest-opened first. A file that can't be read is skipped rather than hiding every other campaign.
  list(): CampaignSummary[] {
    const campaigns: CampaignSummary[] = []
    for (const name of readdirSync(this.dir)) {
      const id = name.replace(/\.sqlite$/, '')
      if (!name.endsWith('.sqlite') || !isCampaignId(id)) continue
      try {
        const summary = this.get(id)
        if (summary) campaigns.push(summary)
      } catch {
        // Unreadable or from a newer version; leave it out of the list.
      }
    }
    return campaigns.sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
  }

  get(id: string): CampaignSummary | undefined {
    if (!isCampaignId(id) || !existsSync(this.file(id))) return undefined
    return this.withDb(id, readSummary)
  }

  // Expects input already checked with cleanNewCampaign.
  create(input: NewCampaign, now = new Date()): CampaignSummary {
    const newId = () => makeCampaignId(input.name, () => randomInt(0, 1_000_000) / 1_000_000)
    let id = newId()
    while (existsSync(this.file(id))) id = newId()
    const stamp = now.toISOString()
    this.withDb(id, (db) => {
      db.exec('BEGIN')
      try {
        db.prepare(
          'INSERT INTO campaign (id, name, profile_id, aggressor_id, cycle, created_at, last_opened_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
        ).run(id, input.name, input.profileId, input.aggressorId, stamp, stamp)
        const addMap = db.prepare('INSERT INTO campaign_map (world_name, position) VALUES (?, ?)')
        input.maps.forEach((map, position) => addMap.run(map, position))
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    })
    return this.get(id)!
  }

  // The campaign's file, for removing it (the caller moves it to the Recycle Bin rather than erasing it).
  // undefined when there is no such campaign.
  fileFor(id: string): string | undefined {
    if (!isCampaignId(id)) return undefined
    const file = this.file(id)
    return existsSync(file) ? file : undefined
  }

  markOpened(id: string, now = new Date()): CampaignSummary | undefined {
    if (!this.get(id)) return undefined
    this.withDb(id, (db) => db.prepare('UPDATE campaign SET last_opened_at = ?').run(now.toISOString()))
    return this.get(id)
  }
}
