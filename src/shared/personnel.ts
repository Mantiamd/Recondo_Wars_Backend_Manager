import type { CampaignSummary } from './campaign'
import { dayOf, firstCycleOf, type Mission } from './mission'
import { LEFT_REASON } from './remains'
import type { RosterMember } from './roster'
import { nameOf, type WorldEvent, type WorldState } from './world'

// Player pages (docs/PLAYER_PAGES_PROPOSAL.md): each player's service record, worked out from a campaign's own
// missions and history, never stored in the campaign. The roster keeps each campaign's part as last read (the
// service ledger in roster.sqlite), so a player's record follows them from campaign to campaign and outlives a
// campaign deleted from this PC. Nothing here reaches an AI view.

export interface ServiceCounts {
  // Missions gone on with a team, and the days of them in the field (every day that went out, the last included).
  missions: number
  days: number
  // Nights spent out on a RON.
  ronNights: number
  // Missions flown or run in support (pilots, boat crews).
  support: number
  // Times their status was set to wounded, KIA or MIA, from the history (corrected changes left out).
  wounded: number
  killed: number
  missing: number
}

export const NO_SERVICE: ServiceCounts = { missions: 0, days: 0, ronNights: 0, support: 0, wounded: 0, killed: 0, missing: 0 }

export interface ServiceMission {
  // The mission's first cycle, which names it in its campaign.
  mission: number
  title: string
  // The campaign team the mission was the mission of; none on a mission with no team.
  team?: number
  days: number
  as: 'team' | 'support'
}

// One campaign's part of one player's record.
export interface CampaignService {
  campaign: string
  name: string
  kind: 'campaign' | 'single'
  person: number
  // Their name in that campaign (a linked person's is the roster's).
  personName: string
  rank: string
  team: string
  position: string
  status: string
  counts: ServiceCounts
  missions: ServiceMission[]
}

const GONE_OUT = new Set(['issued', 'results', 'closed'])
const text = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value))

// A mission's name on a page: the order's title cut to the operation's name ("Operation STOP THE BOATS AT THE FORK"),
// since an order's title line runs on with the target, the unit and when it was issued. An order with no operation
// named is cut short.
export function shortTitle(order: string): string {
  const named = /\bOperation\s+[^.:;,\n]+/i.exec(order)?.[0]?.trim()
  const title = named ?? order.trim()
  return title.length > 80 ? `${title.slice(0, 79).trimEnd()}…` : title
}

// How many times a person's status was set to `status`: each change to it from anything else, a record made with it
// included. A change since corrected, and the correction itself, do not count.
export function timesBecame(events: WorldEvent[], person: number, status: string): number {
  return events.filter(
    (e) =>
      e.table === 'person' &&
      e.recordId === person &&
      (e.kind === 'create' || e.kind === 'update') &&
      e.corrects === null &&
      e.correctedBy === null &&
      e.after?.status === status &&
      (e.before?.status ?? null) !== status
  ).length
}

// The times a person was killed, from the history (corrected changes left out): each change to KIA, and each man left
// in the field (recorded MIA with LEFT_REASON, remains.ts), whose remains coming home later (MIA to KIA) is not a
// second death.
export function deathsOf(events: WorldEvent[], person: number): number {
  let deaths = 0
  let leftMissing = false
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    if (e.table !== 'person' || e.recordId !== person || (e.kind !== 'create' && e.kind !== 'update') || e.corrects !== null || e.correctedBy !== null) continue
    const before = e.before?.status ?? null
    const after = e.after?.status ?? null
    if (after === before) continue
    if (after === 'MIA' && e.reason.endsWith(LEFT_REASON)) {
      deaths++
      leftMissing = true
      continue
    }
    if (after === 'KIA' && !(before === 'MIA' && leftMissing)) deaths++
    leftMissing = false
  }
  return deaths
}

// A person's record in one campaign: the missions they went on (as the team or in support), counted once each
// however many days they ran, and their wounds and deaths from the history.
export function serviceOf(campaign: Pick<CampaignSummary, 'id' | 'name'> & { kind?: string }, state: WorldState, events: WorldEvent[], missions: Mission[], person: number): CampaignService | undefined {
  const record = state.person.find((p) => p.id === person)
  if (!record) return undefined
  const days = missions.filter((m) => GONE_OUT.has(m.status))
  const byMission = new Map<number, Mission[]>()
  for (const day of days) byMission.set(firstCycleOf(day), [...(byMission.get(firstCycleOf(day)) ?? []), day])

  const counts: ServiceCounts = { ...NO_SERVICE }
  const list: ServiceMission[] = []
  for (const [first, ofMission] of [...byMission.entries()].sort((a, b) => a[0] - b[0])) {
    const sorted = ofMission.sort((a, b) => dayOf(a) - dayOf(b))
    const newest = sorted.at(-1)!
    const out = sorted.filter((d) => d.party?.includes(person))
    const supported = sorted.some((d) => d.support?.includes(person))
    if (out.length === 0 && !supported) continue
    const order = [...sorted].reverse().find((d) => d.brief?.title)?.brief?.title
    const title = (order && shortTitle(order)) || newest.title || `Mission, cycle ${first}`
    const team = newest.team !== undefined ? { team: newest.team } : {}
    if (out.length > 0) {
      counts.missions++
      counts.days += out.length
      counts.ronNights += out.filter((d) => d.ron).length
      list.push({ mission: first, title, ...team, days: out.length, as: 'team' })
    } else {
      counts.support++
      list.push({ mission: first, title, ...team, days: sorted.length, as: 'support' })
    }
  }
  counts.wounded = timesBecame(events, person, 'wounded')
  counts.killed = deathsOf(events, person)
  counts.missing = timesBecame(events, person, 'MIA')

  const team = state.team.find((t) => t.id === record.values.team)
  return {
    campaign: campaign.id,
    name: campaign.name,
    kind: campaign.kind === 'single' ? 'single' : 'campaign',
    person,
    personName: nameOf('person', record.values),
    rank: text(record.values.rank),
    team: team ? nameOf('team', team.values) : '',
    position: text(record.values.role),
    status: text(record.values.status),
    counts,
    missions: list
  }
}

// Every linked person's record in one campaign, by roster member: what the ledger keeps for it.
export function campaignService(campaign: Pick<CampaignSummary, 'id' | 'name'> & { kind?: string }, state: WorldState, events: WorldEvent[], missions: Mission[]): { member: string; record: CampaignService }[] {
  return state.person.flatMap((p) => {
    const member = typeof p.values.member === 'string' && /^[0-9a-f]{16}$/.test(p.values.member) ? p.values.member : undefined
    const record = member ? serviceOf(campaign, state, events, missions, p.id) : undefined
    return member && record ? [{ member, record }] : []
  })
}

export const addCounts = (a: ServiceCounts, b: ServiceCounts): ServiceCounts => ({
  missions: a.missions + b.missions,
  days: a.days + b.days,
  ronNights: a.ronNights + b.ronNights,
  support: a.support + b.support,
  wounded: a.wounded + b.wounded,
  killed: a.killed + b.killed,
  missing: a.missing + b.missing
})

// A player's whole record: every campaign's part added up. Single missions count towards the totals but are not
// campaigns.
export interface Career {
  counts: ServiceCounts
  campaigns: number
  singles: number
  // Each campaign's name and how they ended it (or stand in it now), oldest first as the ledger keeps them.
  served: { name: string; kind: CampaignService['kind']; rank: string; team: string; status: string }[]
}

export function careerOf(records: CampaignService[]): Career {
  return {
    counts: records.reduce((sum, r) => addCounts(sum, r.counts), { ...NO_SERVICE }),
    campaigns: records.filter((r) => r.kind === 'campaign').length,
    singles: records.filter((r) => r.kind === 'single').length,
    served: records.map((r) => ({ name: r.name, kind: r.kind, rank: r.rank, team: r.team, status: r.status }))
  }
}

// --- What a campaign and its boards are given ------------------------------------------------------------------------

// A player's page as a campaign sees it, by the campaign's person id. `member` is there only for a person linked to
// the roster; `career` is then every campaign's part, this one's as read now.
export interface PersonPage {
  person: number
  here: CampaignService
  member?: Pick<RosterMember, 'id' | 'name' | 'picture' | 'roles' | 'pageNotes'>
  career: Career
}

// The Wall: every player in the group, and the times they have been killed across all campaigns.
export interface WallEntry {
  member: string
  name: string
  team: string
  killed: number
  picture?: string
}

export interface Personnel {
  pages: PersonPage[]
  wall: WallEntry[]
}

// The most killed first, then by name.
export const wallOrder = (a: WallEntry, b: WallEntry): number => b.killed - a.killed || a.name.localeCompare(b.name)

// One line about a player for /me in Discord: who they are and their record in counts. Nothing of any mission.
export function serviceLine(name: string, team: string, roles: string[], career: Career): string {
  const c = career.counts
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
  const parts = [
    `${plural(c.missions, 'mission')} (${plural(c.days, 'day')} in the field${c.ronNights > 0 ? `, ${plural(c.ronNights, 'RON night')}` : ''})`,
    ...(c.support > 0 ? [`${plural(c.support, 'support sortie')}`] : []),
    `wounded ${c.wounded}×`,
    `killed ${c.killed}×`,
    ...(c.missing > 0 ? [`missing ${c.missing}×`] : [])
  ]
  const where = career.campaigns > 0 ? ` across ${plural(career.campaigns, 'campaign')}` : ''
  return `**${name}**${team ? `, ${team}` : ''}${roles.length > 0 ? `. Roles: ${roles.join(', ')}` : ''}. ${parts.join(', ')}${where}.`
}
