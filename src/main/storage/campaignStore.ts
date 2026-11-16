import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isCampaignId, makeCampaignId, type CampaignSummary } from '../../shared/campaign'
import { isProfileId, type ProfileId } from '../../shared/profiles'

// One SQLite file per campaign (<id>.sqlite in the campaigns folder), so a campaign can be copied, backed up or
// deleted as a single file. node:sqlite ships with Electron's Node, so there is no native module to rebuild.
//
// Schema versions are tracked with PRAGMA user_version; add a step to MIGRATIONS for every change.
const MIGRATIONS: string[] = [
  `CREATE TABLE campaign (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     profile_id TEXT NOT NULL,
     cycle INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     last_opened_at TEXT NOT NULL
   )`
]

interface CampaignRow {
  id: string
  name: string
  profile_id: string
  cycle: number
  created_at: string
  last_opened_at: string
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

function toSummary(row: CampaignRow): CampaignSummary | undefined {
  if (!isProfileId(row.profile_id)) return undefined
  return {
    id: row.id,
    name: row.name,
    profileId: row.profile_id,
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

  private withDb<T>(id: string, fn: (db: DatabaseSync) => T): T {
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
    return this.withDb(id, (db) => {
      const row = db.prepare('SELECT * FROM campaign LIMIT 1').get() as CampaignRow | undefined
      return row && toSummary(row)
    })
  }

  create(name: string, profileId: ProfileId, now = new Date()): CampaignSummary {
    let id = makeCampaignId(name, () => randomInt(0, 1_000_000) / 1_000_000)
    while (existsSync(this.file(id))) id = makeCampaignId(name, () => randomInt(0, 1_000_000) / 1_000_000)
    const stamp = now.toISOString()
    this.withDb(id, (db) => {
      db.prepare(
        'INSERT INTO campaign (id, name, profile_id, cycle, created_at, last_opened_at) VALUES (?, ?, ?, 0, ?, ?)'
      ).run(id, name, profileId, stamp, stamp)
    })
    return this.get(id)!
  }

  markOpened(id: string, now = new Date()): CampaignSummary | undefined {
    if (!this.get(id)) return undefined
    this.withDb(id, (db) => db.prepare('UPDATE campaign SET last_opened_at = ?').run(now.toISOString()))
    return this.get(id)
  }
}
