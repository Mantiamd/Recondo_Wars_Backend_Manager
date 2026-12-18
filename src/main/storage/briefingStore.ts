import type { DatabaseSync } from 'node:sqlite'
import { cleanBasis, type BriefingData, type IntelReport, type MissionItem } from '../../shared/briefing'
import type { CampaignStore } from './campaignStore'
import { isStage } from '../../shared/chain'

// Persists the briefing officer's intel reports and leads / taskings in the campaign file (schema version 3).
// Validation happens before this, in src/shared/briefing.ts; this class only reads and writes rows.
// Callers must confirm the campaign exists first (opening a missing campaign file would create it).

interface ReportRow {
  id: number
  cycle: number
  source: string
  reliability: string
  credibility: number
  map: string | null
  grid: string | null
  subject: string
  body: string
  game_time: string | null
  created_at: string
}

interface MissionRow {
  id: number
  kind: string
  cycle: number
  team: number | null
  mission_type: string
  target: string
  map: string | null
  grid: string | null
  summary: string
  expires_cycle: number | null
  basis: string | null
  call_out: string | null
  // Missing in a file from before schema step 15 that is being read without being upgraded.
  plan_step?: number | null
  // Missing before schema step 16.
  follow_on?: string | null
  // Missing before schema step 21.
  target_kind?: string | null
  // Missing before schema step 22.
  stage?: string | null
  status: string
  response: string | null
  created_at: string
  updated_at: string
}

const orUndefined = <T>(v: T | null): T | undefined => (v === null ? undefined : v)

function basisOf(text: string | null): number[] | undefined {
  if (!text) return undefined
  try {
    return cleanBasis(JSON.parse(text))
  } catch {
    return undefined
  }
}

function toReport(r: ReportRow): IntelReport {
  return {
    id: r.id,
    cycle: r.cycle,
    source: r.source,
    reliability: r.reliability as IntelReport['reliability'],
    credibility: r.credibility as IntelReport['credibility'],
    map: orUndefined(r.map),
    grid: orUndefined(r.grid),
    subject: r.subject,
    body: r.body,
    ...(r.game_time ? { gameTime: r.game_time } : {}),
    createdAt: r.created_at
  }
}

function callOutOf(text: string | null): MissionItem['callOut'] {
  if (!text) return undefined
  try {
    const v = JSON.parse(text) as { handledElsewhere?: unknown }
    return v.handledElsewhere === 'pending' || v.handledElsewhere === 'done' ? { handledElsewhere: v.handledElsewhere } : {}
  } catch {
    return {}
  }
}

function followOnOf(text: string | null | undefined): MissionItem['followOn'] {
  if (!text) return undefined
  try {
    const v = JSON.parse(text) as { mission?: unknown; day?: unknown }
    return Number.isInteger(v.mission) && Number.isInteger(v.day) ? { mission: v.mission as number, day: v.day as number } : undefined
  } catch {
    return undefined
  }
}

function toMission(r: MissionRow): MissionItem {
  return {
    id: r.id,
    kind: r.kind as MissionItem['kind'],
    cycle: r.cycle,
    team: orUndefined(r.team),
    missionType: r.mission_type,
    target: r.target,
    map: orUndefined(r.map),
    grid: orUndefined(r.grid),
    summary: r.summary,
    expiresCycle: orUndefined(r.expires_cycle),
    ...(basisOf(r.basis) ? { basis: basisOf(r.basis) } : {}),
    ...(callOutOf(r.call_out) ? { callOut: callOutOf(r.call_out) } : {}),
    ...(typeof r.plan_step === 'number' ? { planStep: r.plan_step } : {}),
    ...(followOnOf(r.follow_on) ? { followOn: followOnOf(r.follow_on) } : {}),
    ...(r.target_kind ? { targetKind: r.target_kind } : {}),
    ...(isStage(r.stage) ? { stage: r.stage } : {}),
    status: r.status as MissionItem['status'],
    response: orUndefined(r.response),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

function read(db: DatabaseSync): BriefingData {
  return {
    reports: (db.prepare('SELECT * FROM intel_report ORDER BY id DESC').all() as unknown as ReportRow[]).map(toReport),
    missions: (db.prepare('SELECT * FROM mission_item ORDER BY id DESC').all() as unknown as MissionRow[]).map(toMission)
  }
}

export class BriefingStore {
  constructor(private readonly campaigns: CampaignStore) {}

  get(campaignId: string): BriefingData {
    return this.campaigns.withDb(campaignId, read)
  }

  addReport(campaignId: string, r: Omit<IntelReport, 'id'>): BriefingData {
    return this.campaigns.withDb(campaignId, (db) => {
      db.prepare(
        `INSERT INTO intel_report (cycle, source, reliability, credibility, map, grid, subject, body, game_time, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(r.cycle, r.source, r.reliability, r.credibility, r.map ?? null, r.grid ?? null, r.subject, r.body, r.gameTime ?? null, r.createdAt)
      return read(db)
    })
  }

  addMission(campaignId: string, m: Omit<MissionItem, 'id'>): BriefingData {
    return this.campaigns.withDb(campaignId, (db) => {
      db.prepare(
        `INSERT INTO mission_item (kind, cycle, team, mission_type, target, map, grid, summary, expires_cycle, basis, call_out, plan_step, follow_on, target_kind, stage, status, response, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        m.kind,
        m.cycle,
        m.team ?? null,
        m.missionType,
        m.target,
        m.map ?? null,
        m.grid ?? null,
        m.summary,
        m.expiresCycle ?? null,
        m.basis && m.basis.length > 0 ? JSON.stringify(m.basis) : null,
        m.callOut ? JSON.stringify(m.callOut) : null,
        m.planStep ?? null,
        m.followOn ? JSON.stringify(m.followOn) : null,
        m.targetKind ?? null,
        m.stage ?? null,
        m.status,
        m.response ?? null,
        m.createdAt,
        m.updatedAt
      )
      return read(db)
    })
  }

  // `team` null makes the item no team's (a campaign chain lead put back on offer); left out, the team is kept.
  updateMission(campaignId: string, id: number, change: Pick<MissionItem, 'status' | 'response' | 'updatedAt'> & Pick<Partial<MissionItem>, 'callOut'> & { team?: number | null }): BriefingData {
    return this.campaigns.withDb(campaignId, (db) => {
      if (change.team !== undefined) db.prepare('UPDATE mission_item SET team = ? WHERE id = ?').run(change.team, id)
      if (change.callOut) db.prepare('UPDATE mission_item SET call_out = ? WHERE id = ?').run(JSON.stringify(change.callOut), id)
      db.prepare('UPDATE mission_item SET status = ?, response = ?, updated_at = ? WHERE id = ?').run(
        change.status,
        change.response ?? null,
        change.updatedAt,
        id
      )
      return read(db)
    })
  }

  remove(campaignId: string, kind: 'report' | 'mission', id: number): BriefingData {
    return this.campaigns.withDb(campaignId, (db) => {
      db.prepare(kind === 'report' ? 'DELETE FROM intel_report WHERE id = ?' : 'DELETE FROM mission_item WHERE id = ?').run(id)
      return read(db)
    })
  }
}
