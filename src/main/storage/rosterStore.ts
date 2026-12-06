import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { cleanRoles, type Roster, type RosterMember, type RosterTeam } from '../../shared/roster'
import type { CampaignService } from '../../shared/personnel'

// The roster's file (docs/ROSTER_PROPOSAL.md): roster.sqlite in the app's data folder, beside the map library. One
// for the PC, shared by every campaign; never copied into a campaign. Discord names and ids live only here.
const MIGRATIONS: string[] = [
  `CREATE TABLE team (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     active INTEGER NOT NULL DEFAULT 1,
     position INTEGER NOT NULL
   );
   CREATE TABLE member (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     team TEXT,
     notes TEXT NOT NULL DEFAULT '',
     in_group INTEGER NOT NULL DEFAULT 1,
     discord_name TEXT NOT NULL DEFAULT '',
     discord_id TEXT NOT NULL DEFAULT '',
     position INTEGER NOT NULL
   );`,
  // Each team's patch (a PNG data URL, or empty).
  `ALTER TABLE team ADD COLUMN patch TEXT NOT NULL DEFAULT '';`,
  // Each player's page (docs/PLAYER_PAGES_PROPOSAL.md): picture, roles (a JSON list) and notes for every player to
  // read; and the service ledger, each campaign's part of a player's record as last read, so it outlives the campaign.
  `ALTER TABLE member ADD COLUMN picture TEXT NOT NULL DEFAULT '';
   ALTER TABLE member ADD COLUMN roles TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE member ADD COLUMN page_notes TEXT NOT NULL DEFAULT '';
   CREATE TABLE service (
     member TEXT NOT NULL,
     campaign TEXT NOT NULL,
     record TEXT NOT NULL,
     updated TEXT NOT NULL,
     PRIMARY KEY (member, campaign)
   );`
]

interface TeamRow {
  id: string
  name: string
  notes: string
  active: number
  patch: string
}
interface MemberRow {
  id: string
  name: string
  team: string | null
  notes: string
  in_group: number
  discord_name: string
  discord_id: string
  picture: string
  roles: string
  page_notes: string
}

const rolesOf = (json: string): string[] => {
  try {
    return cleanRoles(JSON.parse(json))
  } catch {
    return []
  }
}

export class RosterStore {
  constructor(private readonly file: string) {}

  private withDb<T>(fn: (db: DatabaseSync) => T): T {
    if (!existsSync(dirname(this.file))) mkdirSync(dirname(this.file), { recursive: true })
    const db = new DatabaseSync(this.file)
    try {
      const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
      if (version > MIGRATIONS.length) throw new Error('The roster was saved by a newer version of the app.')
      for (let step = version; step < MIGRATIONS.length; step++) {
        db.exec('BEGIN')
        try {
          db.exec(MIGRATIONS[step]!)
          db.exec(`PRAGMA user_version = ${step + 1}`)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      }
      return fn(db)
    } finally {
      db.close()
    }
  }

  get(): Roster {
    return this.withDb((db) => ({
      teams: (db.prepare('SELECT id, name, notes, active, patch FROM team ORDER BY position').all() as unknown as TeamRow[]).map((r) => ({ id: r.id, name: r.name, notes: r.notes, active: r.active === 1, patch: r.patch })),
      members: (db.prepare('SELECT id, name, team, notes, in_group, discord_name, discord_id, picture, roles, page_notes FROM member ORDER BY position').all() as unknown as MemberRow[]).map((r) => ({
        id: r.id,
        name: r.name,
        team: r.team,
        notes: r.notes,
        inGroup: r.in_group === 1,
        discordName: r.discord_name,
        discordId: r.discord_id,
        picture: r.picture,
        roles: rolesOf(r.roles),
        pageNotes: r.page_notes
      }))
    }))
  }

  saveTeam(team: RosterTeam): void {
    this.withDb((db) => {
      const next = (db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM team').get() as { n: number }).n
      db.prepare(
        `INSERT INTO team (id, name, notes, active, patch, position) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, notes = excluded.notes, active = excluded.active, patch = excluded.patch`
      ).run(team.id, team.name, team.notes, team.active ? 1 : 0, team.patch, next)
    })
  }

  saveMember(member: RosterMember): void {
    this.withDb((db) => {
      const next = (db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM member').get() as { n: number }).n
      db.prepare(
        `INSERT INTO member (id, name, team, notes, in_group, discord_name, discord_id, picture, roles, page_notes, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, team = excluded.team, notes = excluded.notes, in_group = excluded.in_group,
           discord_name = excluded.discord_name, discord_id = excluded.discord_id, picture = excluded.picture, roles = excluded.roles, page_notes = excluded.page_notes`
      ).run(member.id, member.name, member.team, member.notes, member.inGroup ? 1 : 0, member.discordName, member.discordId, member.picture, JSON.stringify(member.roles), member.pageNotes, next)
    })
  }

  // A team with members is not removed from under them.
  removeTeam(id: string): boolean {
    return this.withDb((db) => {
      const used = (db.prepare('SELECT COUNT(*) AS n FROM member WHERE team = ?').get(id) as { n: number }).n
      if (used > 0) return false
      db.prepare('DELETE FROM team WHERE id = ?').run(id)
      return true
    })
  }

  removeMember(id: string): void {
    this.withDb((db) => {
      db.prepare('DELETE FROM member WHERE id = ?').run(id)
      db.prepare('DELETE FROM service WHERE member = ?').run(id)
    })
  }

  // --- The service ledger -----------------------------------------------------------------------------------------

  // Every campaign's part of every player's record, as last read.
  service(): { member: string; record: CampaignService }[] {
    return this.withDb((db) =>
      (db.prepare('SELECT member, record FROM service ORDER BY updated').all() as unknown as { member: string; record: string }[]).flatMap((r) => {
        try {
          return [{ member: r.member, record: JSON.parse(r.record) as CampaignService }]
        } catch {
          return []
        }
      })
    )
  }

  // One campaign's parts, read again: replaces what the ledger held for that campaign.
  saveService(campaign: string, records: { member: string; record: CampaignService }[], now = new Date()): void {
    this.withDb((db) => {
      db.exec('BEGIN')
      try {
        db.prepare('DELETE FROM service WHERE campaign = ?').run(campaign)
        const put = db.prepare('INSERT INTO service (member, campaign, record, updated) VALUES (?, ?, ?, ?)')
        for (const r of records) put.run(r.member, campaign, JSON.stringify(r.record), now.toISOString())
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }
}
