import type { LeadPerson } from './leadMan'
import type { CampaignSummary } from './campaign'
import { getGuidance, type BriefingGuidance } from './guidance'
import { getProfile, type BrieferRole } from './profiles'
import { formatGameTime, hoursBetween, isGameTime } from './mission'
import { normalizeGrid } from './rw2/contract'
import { kindOf } from './recipes'
import { isStage, type Stage } from './chain'

// Intel reports and missions from the briefing officer (NILO for SEAL Teams, Ops Officer for MACV-SOG; decision
// D17). Everything here is shared by the main process and the browser preview, so both apply the same checks.
// Storage only keeps what these functions return.

// Source reliability (letter) and information credibility (number), the period two-part grading, e.g. "B-3".
export const RELIABILITY = [
  { id: 'A', label: 'Completely reliable' },
  { id: 'B', label: 'Usually reliable' },
  { id: 'C', label: 'Fairly reliable' },
  { id: 'D', label: 'Not usually reliable' },
  { id: 'E', label: 'Unreliable' },
  { id: 'F', label: 'Reliability cannot be judged' }
] as const
export type Reliability = (typeof RELIABILITY)[number]['id']

export const CREDIBILITY = [
  { id: 1, label: 'Confirmed by other sources' },
  { id: 2, label: 'Probably true' },
  { id: 3, label: 'Possibly true' },
  { id: 4, label: 'Doubtfully true' },
  { id: 5, label: 'Improbable' },
  { id: 6, label: 'Truth cannot be judged' }
] as const
export type Credibility = (typeof CREDIBILITY)[number]['id']

export const LIMITS = { subject: 120, body: 4000, target: 120, summary: 2000, response: 500 } as const

export interface IntelReport {
  id: number
  cycle: number
  source: string
  reliability: Reliability
  credibility: Credibility
  map?: string
  grid?: string
  subject: string
  body: string
  // The game time it was filed at: the clock of the team's mission when the staff wrote it, else the campaign's.
  // Missing on reports from before schema step 13; those are dated by cycle only.
  gameTime?: string
  createdAt: string
}
export type NewIntelReport = Pick<IntelReport, 'source' | 'reliability' | 'credibility' | 'map' | 'grid' | 'subject' | 'body'>

// open: on offer (lead) / issued (tasking). accepted: picked by the team / accepted. declined: passed on / pushed
// back. complete and cancelled are closed. An open lead past its expiry cycle is shown as stale (not stored).
export const MISSION_STATUSES = ['open', 'accepted', 'declined', 'complete', 'cancelled'] as const
export type MissionStatus = (typeof MISSION_STATUSES)[number]

export interface MissionItem {
  id: number
  kind: BrieferRole['flow']
  cycle: number
  // The team it is for (decision B22). One without a team is for whichever team is working, as before teams were
  // told apart.
  team?: number
  missionType: string
  target: string
  map?: string
  grid?: string
  summary: string
  // The intel reports it rests on, by id (schema step 13), so the team can weigh the intel behind each lead. A report
  // since deleted is simply not found.
  basis?: number[]
  // Leads only: the last cycle the lead can still be picked up.
  expiresCycle?: number
  // A call-out (the user, 2026-12-04): an emergency tasking the game master sent in between missions, which takes the
  // place of the team's planned mission. Never stale, never counted against the briefing officer's room, never
  // chosen among leads. `handledElsewhere` once the team said "not tonight": 'pending' until the game master has
  // left its mark on the world off screen, then 'done'.
  callOut?: { handledElsewhere?: 'pending' | 'done' }
  // The campaign plan's step it was issued for (campaignPlan.ts, schema step 15), so the plan knows where it stands.
  planStep?: number
  // A follow-on (schema step 16): a task the TOC gave the team in the field during a night out, with a FRAGO, for the
  // next day of the same mission. `mission` is that mission's first cycle and `day` the day it was given for. It is an
  // order, issued accepted; it is never chosen among leads, counted against room, or judged with the mission's own
  // tasking: it is judged on the tasks drafted for it (MissionInstruction.followOn).
  followOn?: { mission: number; day: number }
  // The target kind it is about (recipes.ts, schema step 21): one of its mission type's `targets`. None on a lead from
  // before kinds were asked for, or of a type with no recipe.
  targetKind?: string
  // The stage of the campaign chain it was given in (chain.ts, schema step 22), stamped by the app. None while no chain
  // runs, and on a type outside the chain, a call-out or a follow-on.
  stage?: Stage
  status: MissionStatus
  // The team's reason for passing or pushing back, or a closing note.
  response?: string
  createdAt: string
  updatedAt: string
}
export type NewMissionItem = Pick<MissionItem, 'missionType' | 'target' | 'map' | 'grid' | 'summary' | 'expiresCycle' | 'team' | 'basis' | 'callOut' | 'planStep' | 'followOn' | 'targetKind' | 'stage'>

// An ordinary lead or tasking: anything but a call-out or a follow-on, which are never chosen among leads or counted
// against room.
export const isOrdinary = (item: Pick<MissionItem, 'callOut' | 'followOn'>): boolean => !item.callOut && !item.followOn

// The follow-ons given to a mission in the field (any status), oldest first.
export const followOnsOf = (items: readonly MissionItem[], mission: { firstCycle?: number; cycle: number; team?: number }): MissionItem[] =>
  items.filter((m) => m.followOn?.mission === (mission.firstCycle ?? mission.cycle) && forTeam(m, mission.team)).sort((a, b) => a.id - b.id)

// The follow-on given for one day of a mission, still standing (not withdrawn).
export const followOnFor = (items: readonly MissionItem[], mission: { firstCycle?: number; cycle: number; team?: number; day?: number }): MissionItem | undefined =>
  followOnsOf(items, mission).find((m) => m.followOn!.day === (mission.day ?? 1) && m.status !== 'cancelled')

// Whether the team has heard of a follow-on: once its FRAGO is on its mission. Until then (no task placed yet, or one
// withdrawn when its day went out) it is the game master's alone, so the players' lists, the Operations Map, the
// boards and Discord leave it out. A follow-on of a mission not among those given (another team's) is shown.
export function followOnHeard(item: MissionItem, missions: readonly { firstCycle?: number; cycle: number; fragos?: readonly { item: number }[] }[]): boolean {
  if (!item.followOn) return true
  const days = missions.filter((m) => (m.firstCycle ?? m.cycle) === item.followOn!.mission)
  return days.length === 0 || days.some((m) => (m.fragos ?? []).some((f) => f.item === item.id))
}

// A lead or tasking that counts against the room and can be planned to: active and not a call-out.
export const isLiveItem = (item: MissionItem, cycle: number): boolean => isOrdinary(item) && isActive(item, cycle)

// The call-out a mission answers, when it answers one: the mission is planned, ordered and judged on it alone.
export const callOutOf = (items: MissionItem[], mission: { callOut?: number }): MissionItem | undefined =>
  mission.callOut === undefined ? undefined : items.find((m) => m.id === mission.callOut && m.callOut)

// The open call-out for a team, if one has come in.
export const openCallOut = (items: MissionItem[], team: number | undefined): MissionItem | undefined =>
  items.find((m) => m.callOut && m.status === 'open' && forTeam(m, team))

// The team's accepted leads and taskings on a mission's map: what it was sent out to do. One accepted on another map
// waits for a mission there, whatever comes of this one.
export const acceptedFor = (items: readonly MissionItem[], mission: { team?: number; map: string }): MissionItem[] =>
  items.filter((m) => isOrdinary(m) && m.status === 'accepted' && forTeam(m, mission.team) && onMap(m, mission.map))

// The mission type a mission is built to: its own (a single mission, or a patrol the team chose), the call-out it
// answers, or else the team's accepted lead or tasking. Undefined when none is known. Every rule that depends on what
// the team was sent to do asks this, so the debrief, the close and the boards agree.
export function missionBuiltTo(mission: { missionType?: string; callOut?: number; team?: number; map: string }, items: MissionItem[]): string | undefined {
  if (mission.missionType) return mission.missionType
  if (mission.callOut !== undefined) return callOutOf(items, mission)?.missionType
  return acceptedFor(items, mission)[0]?.missionType
}

// Every mission type a mission is built to: its own (missionBuiltTo) and those of the follow-ons it was given in the
// field and has not had withdrawn. The debrief asks the questions of each.
export function missionTypesBuiltTo(mission: { missionType?: string; callOut?: number; team?: number; map: string; firstCycle?: number; cycle: number }, items: MissionItem[]): string[] {
  const own = missionBuiltTo(mission, items)
  const follow = followOnsOf(items, mission).filter((m) => m.status !== 'cancelled').map((m) => m.missionType)
  return [...new Set([...(own ? [own] : []), ...follow])]
}

// Whether an item is this team's: its own, or one for no team in particular.
export const forTeam = (item: Pick<MissionItem, 'team'>, team: number | undefined): boolean => team === undefined || item.team === undefined || item.team === team

// Whether a lead or tasking is on a mission's map. Every map has its own grid, so in a campaign of several maps a lead
// on another map is no lead for this mission. One with no map (older ones) counts for any.
export const onMap = (item: Pick<MissionItem, 'map'>, map: string): boolean => item.map === undefined || item.map === '' || item.map === map

export interface BriefingData {
  reports: IntelReport[]
  missions: MissionItem[]
}
// What the briefing screens are given: the items, and the cycle a lead is judged at (see isStale).
export interface BriefingView extends BriefingData {
  leadCycle: number
  // The man each lead about a campaign character is about, by item id (leadMan.ts): his name, role and file photo.
  people?: Record<number, LeadPerson>
}
export type BriefingResult = { ok: true; briefing: BriefingView } | { ok: false; message: string }

type Checked<T> = { value: T } | { problem: string }

const STATUS_LABELS: Record<BrieferRole['flow'], Record<MissionStatus, string>> = {
  leads: { open: 'Open', accepted: 'Selected', declined: 'Passed', complete: 'Complete', cancelled: 'Withdrawn' },
  tasking: { open: 'Issued', accepted: 'Accepted', declined: 'Pushback', complete: 'Complete', cancelled: 'Cancelled' }
}

// Whether a lead has gone stale, judged at `cycle`. Pass the lead cycle: the first cycle of the mission the team has
// in hand (`firstCycleOf`, `MissionService.leadCycle`), never the campaign's cycle. Issuing a mission moves the
// campaign's cycle, and each day of a mission and every other team's mission takes a cycle of its own, so a lead judged
// by the campaign's cycle could be live when the mission was planned to it and stale when the team came to select it.
// The lead cycle stays the same from planning to close.
export function isStale(item: MissionItem, cycle: number): boolean {
  return item.status === 'open' && item.expiresCycle !== undefined && cycle > item.expiresCycle
}

export function statusLabel(item: MissionItem, cycle: number): string {
  return isStale(item, cycle) ? 'Stale' : STATUS_LABELS[item.kind][item.status]
}

// Counts against the guidance's maxActive: on offer (not stale), accepted, or a tasking pushed back and awaiting the
// Ops Officer. A passed lead does not count; the NILO simply has a free slot.
export function isActive(item: MissionItem, cycle: number): boolean {
  if (item.status === 'open') return !isStale(item, cycle)
  return item.status === 'accepted' || (item.status === 'declined' && item.kind === 'tasking')
}

export function grade(report: Pick<IntelReport, 'reliability' | 'credibility'>): string {
  return `${report.reliability}-${report.credibility}`
}

// How good a grade is, lower being better: reliability first, then credibility. F and 6 (cannot be judged) count
// as the weakest of their kind.
export const gradeRank = (report: Pick<IntelReport, 'reliability' | 'credibility'>): number =>
  RELIABILITY.findIndex((r) => r.id === report.reliability) * 10 + report.credibility

// The reports a lead or tasking rests on, best graded first, then newest. Reports since deleted are left out.
export function intelBehind(item: Pick<MissionItem, 'basis'>, reports: IntelReport[]): IntelReport[] {
  const ids = new Set(item.basis ?? [])
  return reports.filter((r) => ids.has(r.id)).sort((a, b) => gradeRank(a) - gradeRank(b) || b.id - a.id)
}

// How old a report is, as the team would say it: by game time when both are known ("2 days old", "6 hours old"),
// else by cycle.
export function intelAge(report: Pick<IntelReport, 'gameTime' | 'cycle'>, now: { gameTime?: string; cycle: number }): string {
  if (report.gameTime && now.gameTime && isGameTime(report.gameTime) && isGameTime(now.gameTime)) {
    const hours = hoursBetween(report.gameTime, now.gameTime)
    if (hours < 1) return 'new'
    if (hours < 36) return `${hours} hour${hours === 1 ? '' : 's'} old`
    return `${Math.round(hours / 24)} days old`
  }
  const cycles = now.cycle - report.cycle
  return cycles <= 0 ? 'this cycle' : `${cycles} cycle${cycles === 1 ? '' : 's'} old`
}

// One line per report behind a lead, for the screens and the boards: "B-2, 2 days old (filed 3 Mar 1968, 0400): subject".
export function intelLines(item: Pick<MissionItem, 'basis'>, reports: IntelReport[], now: { gameTime?: string; cycle: number }): string[] {
  return intelBehind(item, reports).map((r) => `${grade(r)}, ${intelAge(r, now)}${r.gameTime ? ` (filed ${formatGameTime(r.gameTime)})` : ''}: ${r.subject}`)
}

// Report ids as stored: whole numbers above 0, each once, at most 12.
export function cleanBasis(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined
  const ids = [...new Set(value.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0))].slice(0, 12)
  return ids.length > 0 ? ids : undefined
}

function text(value: unknown, label: string, max: number, required: boolean): Checked<string | undefined> {
  const s = typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : undefined
  if (s === undefined) return { problem: `${label} must be text.` }
  if (s === '') return required ? { problem: `${label} is required.` } : { value: undefined }
  if (s.length > max) return { problem: `${label} is too long (${max} characters at most).` }
  return { value: s }
}

// A map must be one of the campaign's AO maps (returned in the campaign's spelling); a grid is 8 digits, spaces allowed.
function place(campaign: CampaignSummary, map: unknown, grid: unknown): Checked<{ map?: string; grid?: string }> {
  let cleanMap: string | undefined
  if (map !== undefined && map !== null && map !== '') {
    cleanMap = typeof map === 'string' ? campaign.maps.find((m) => m.toLowerCase() === map.trim().toLowerCase()) : undefined
    if (!cleanMap) return { problem: 'The map must be one of the campaign AO maps.' }
  }
  let cleanGrid: string | undefined
  if (grid !== undefined && grid !== null && grid !== '') {
    cleanGrid = typeof grid === 'string' ? normalizeGrid(grid.trim()) : undefined
    if (!cleanGrid) return { problem: 'The grid must be 8 digits, for example 0345 1290.' }
  }
  return { value: { map: cleanMap, grid: cleanGrid } }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
}

// `gameTime` is the clock the report is filed at (the team's mission clock); the campaign's clock when not given.
export function prepareReport(value: unknown, campaign: CampaignSummary, now = new Date(), gameTime?: string): Checked<Omit<IntelReport, 'id'>> {
  const input = record(value)
  if (!input) return { problem: 'No report was given.' }
  const guidance = getGuidance(campaign.profileId)
  const subject = text(input.subject, 'Subject', LIMITS.subject, true)
  if ('problem' in subject) return subject
  const body = text(input.body, 'Report text', LIMITS.body, true)
  if ('problem' in body) return body
  if (!guidance.intelSources.some((s) => s.id === input.source)) return { problem: 'Choose a source from the guidance list.' }
  if (!RELIABILITY.some((r) => r.id === input.reliability)) return { problem: 'Choose a source reliability (A to F).' }
  if (!CREDIBILITY.some((c) => c.id === input.credibility)) return { problem: 'Choose an information credibility (1 to 6).' }
  const where = place(campaign, input.map, input.grid)
  if ('problem' in where) return where
  return {
    value: {
      cycle: campaign.cycle,
      source: input.source as string,
      reliability: input.reliability as Reliability,
      credibility: input.credibility as Credibility,
      ...where.value,
      subject: subject.value!,
      body: body.value!,
      ...(isGameTime(gameTime ?? campaign.gameTime) ? { gameTime: gameTime ?? campaign.gameTime } : {}),
      createdAt: now.toISOString()
    }
  }
}

// Why the briefer cannot issue another lead or tasking right now, or undefined if they can.
// The limit is counted for each team on its own. `cycle` is the lead cycle (see isStale). `limit` is the campaign
// chain's while it runs (chain.ts: ChainNow.limit), in place of the guidance's own, and counts every team's together.
export function issueBlocked(campaign: CampaignSummary, existing: MissionItem[], team: number | undefined, cycle: number, limit?: number): string | undefined {
  const { briefer } = getProfile(campaign.profileId)
  const { rules } = getGuidance(campaign.profileId)
  const max = limit ?? rules.maxActive
  const active = existing.filter((m) => isOrdinary(m) && isActive(m, cycle) && forTeam(m, limit !== undefined ? undefined : team)).length
  if (active < max) return undefined
  return max === 1
    ? `The ${briefer.title} has a ${briefer.item} in hand${team === undefined ? '' : ' for this team'}. Close or cancel it before issuing another.`
    : `The ${briefer.title} already has ${active} active ${briefer.itemPlural} (${limit !== undefined ? 'the campaign chain allows' : 'the guidance allows'} ${max}).`
}

export function defaultExpiry(guidance: BriefingGuidance, cycle: number): number | undefined {
  return guidance.rules.leadLifetimeCycles === null ? undefined : cycle + guidance.rules.leadLifetimeCycles
}

// The recovery of the fallen (remains.ts) is given only on a map where the unit's fallen lie in the field. `fallenOn`
// is undefined where nobody checks (the game master's own hand), and lists those maps where the AI proposed it.
function fallenProblem(campaign: CampaignSummary, missionType: unknown, map: string | undefined, fallenOn: readonly string[] | undefined): string | undefined {
  const type = getGuidance(campaign.profileId).missionTypes.find((t) => t.id === missionType)
  if (!type?.needsFallen || fallenOn === undefined) return undefined
  const on = map || (campaign.maps.length === 1 ? campaign.maps[0] : undefined)
  return on !== undefined && fallenOn.some((m) => m.toLowerCase() === on.toLowerCase()) ? undefined : 'None of the unit’s fallen lie in the field on that map.'
}

// The target kind given for a lead, tasking or follow-on of this type: none when none was given, else one of the type's
// recipe (by id or label). A type with one kind takes it whatever was said.
function kindGiven(campaign: CampaignSummary, missionType: unknown, given: unknown): Checked<string | undefined> {
  if (given === undefined || given === null || given === '') return { value: undefined }
  const targets = getGuidance(campaign.profileId).missionTypes.find((t) => t.id === missionType)?.targets ?? []
  const kind = kindOf(given, targets)
  return kind ? { value: kind } : { problem: targets.length === 0 ? 'That type of mission has no target kinds.' : 'Choose a target kind of that type of mission.' }
}

// The target kind the app gives a call-out: its type's first.
const firstKind = (campaign: CampaignSummary, missionType: string): string | undefined =>
  getGuidance(campaign.profileId).missionTypes.find((t) => t.id === missionType)?.targets?.[0]?.kind

// A call-out the game master sent (the user, 2026-12-04): checked like a lead or tasking, but it needs no room, never
// goes stale and must be of the profile's call-out type. One team has one open call-out at most.
export function prepareCallOut(value: unknown, campaign: CampaignSummary, existing: MissionItem[], now = new Date(), fallenOn?: readonly string[]): Checked<Omit<MissionItem, 'id'>> {
  const input = record(value)
  if (!input) return { problem: 'Nothing was given to issue.' }
  const { briefer } = getProfile(campaign.profileId)
  const callOut = getGuidance(campaign.profileId).callOut
  if (!callOut) return { problem: 'This campaign has no call-outs.' }
  // MACV-SOG: a Bright Light may be for the remains of the unit's own fallen.
  const recovery = callOut.recoveryType !== undefined && input.missionType === callOut.recoveryType
  if (input.missionType !== callOut.missionType && !recovery) return { problem: `A call-out here is a ${callOut.missionType}.` }
  const team = typeof input.team === 'number' && Number.isInteger(input.team) && input.team > 0 ? input.team : undefined
  if (existing.some((m) => m.callOut && m.status === 'open' && forTeam(m, team))) return { problem: 'The team already has a call-out waiting.' }
  const target = text(input.target, 'Target area', LIMITS.target, true)
  if ('problem' in target) return target
  const summary = text(input.summary, 'Summary', LIMITS.summary, true)
  if ('problem' in summary) return summary
  const where = place(campaign, input.map, input.grid)
  if ('problem' in where) return where
  if (!where.value?.grid) return { problem: 'A call-out needs a grid.' }
  const fallen = recovery ? fallenProblem(campaign, input.missionType, where.value.map, fallenOn ?? []) : undefined
  if (fallen) return { problem: fallen }
  const stamp = now.toISOString()
  const missionType = recovery ? callOut.recoveryType! : callOut.missionType
  const targetKind = firstKind(campaign, missionType)
  return {
    value: {
      kind: briefer.flow,
      cycle: campaign.cycle,
      ...(team !== undefined ? { team } : {}),
      missionType,
      target: target.value!,
      ...where.value,
      summary: summary.value!,
      ...(targetKind ? { targetKind } : {}),
      callOut: {},
      status: 'open',
      createdAt: stamp,
      updatedAt: stamp
    }
  }
}

// The mission a follow-on is given to: in the field, the next day still a draft.
export interface FollowOnMission {
  cycle: number
  firstCycle?: number
  day?: number
  status: string
  map: string
  team?: number
}

// A follow-on (the user's choice of 8 December 2026: from a plan step marked for the night out, by the game master's
// hand, or now and then by the staff): checked the same way whoever gives it. Only to a team in the field, for the next
// day while it is still a draft, one per day, on the mission's own map, and of a type the enemy can be given.
export function prepareFollowOn(value: unknown, campaign: CampaignSummary, existing: MissionItem[], mission: FollowOnMission, offered: readonly string[], now = new Date()): Checked<Omit<MissionItem, 'id'>> {
  const input = record(value)
  if (!input) return { problem: 'Nothing was given to issue.' }
  const day = mission.day ?? 1
  if (mission.status !== 'draft' || day < 2) return { problem: 'A follow-on is given only to a team in the field, before its next day goes to the game.' }
  const asked = record(input.followOn)
  if (asked && (asked.mission !== (mission.firstCycle ?? mission.cycle) || asked.day !== day)) return { problem: 'That day of the mission has already gone to the game.' }
  if (followOnFor(existing, mission)) return { problem: 'The team already has a follow-on for this day.' }
  const { briefer } = getProfile(campaign.profileId)
  if (typeof input.missionType !== 'string' || !offered.includes(input.missionType)) return { problem: 'Choose a type of mission the enemy can be given.' }
  const target = text(input.target, 'Target', LIMITS.target, true)
  if ('problem' in target) return target
  const summary = text(input.summary, 'Summary', LIMITS.summary, true)
  if ('problem' in summary) return summary
  if (input.map !== undefined && input.map !== '' && (typeof input.map !== 'string' || input.map.toLowerCase() !== mission.map.toLowerCase())) return { problem: 'A follow-on is on the map the team is on.' }
  const where = place(campaign, mission.map, input.grid)
  if ('problem' in where) return where
  const targetKind = kindGiven(campaign, input.missionType, input.targetKind)
  if ('problem' in targetKind) return targetKind
  const planStep = Number.isInteger(input.planStep) && (input.planStep as number) > 0 ? (input.planStep as number) : undefined
  const basis = cleanBasis(input.basis)
  const stamp = now.toISOString()
  return {
    value: {
      kind: briefer.flow,
      cycle: mission.cycle,
      ...(mission.team !== undefined ? { team: mission.team } : {}),
      missionType: input.missionType,
      target: target.value!,
      ...where.value,
      summary: summary.value!,
      ...(targetKind.value ? { targetKind: targetKind.value } : {}),
      ...(basis && basis.length > 0 ? { basis } : {}),
      ...(planStep !== undefined ? { planStep } : {}),
      followOn: { mission: mission.firstCycle ?? mission.cycle, day },
      status: 'accepted',
      createdAt: stamp,
      updatedAt: stamp
    }
  }
}

export function prepareMission(
  value: unknown,
  campaign: CampaignSummary,
  existing: MissionItem[],
  // The lead cycle of the team it is for (see isStale).
  leadCycle: number,
  now = new Date(),
  // The maps the unit's fallen lie on, where the AI proposed it (fallenProblem).
  fallenOn?: readonly string[],
  // The campaign chain's limit on leads while it runs (issueBlocked), where the AI proposed it.
  limit?: number
): Checked<Omit<MissionItem, 'id'>> {
  const input = record(value)
  if (!input) return { problem: 'Nothing was given to issue.' }
  const { briefer } = getProfile(campaign.profileId)
  const guidance = getGuidance(campaign.profileId)
  const team = typeof input.team === 'number' && Number.isInteger(input.team) && input.team > 0 ? input.team : undefined
  const blocked = issueBlocked(campaign, existing, team, leadCycle, limit)
  if (blocked) return { problem: blocked }
  if (!guidance.missionTypes.some((t) => t.id === input.missionType && !t.noLead)) return { problem: 'Choose a mission type from the guidance list.' }
  const target = text(input.target, 'Target area', LIMITS.target, true)
  if ('problem' in target) return target
  const summary = text(input.summary, 'Summary', LIMITS.summary, true)
  if ('problem' in summary) return summary
  const where = place(campaign, input.map, input.grid)
  if ('problem' in where) return where
  const fallen = fallenProblem(campaign, input.missionType, where.value?.map, fallenOn)
  if (fallen) return { problem: fallen }
  const targetKind = kindGiven(campaign, input.missionType, input.targetKind)
  if ('problem' in targetKind) return targetKind
  let expiresCycle: number | undefined
  if (briefer.flow === 'leads') {
    // A lead must at least be live for the mission in hand, so it is never stale the moment it is offered.
    const floor = Math.max(campaign.cycle, leadCycle)
    const lifetime = defaultExpiry(guidance, campaign.cycle)
    const raw = input.expiresCycle ?? (lifetime === undefined ? undefined : Math.max(lifetime, floor))
    if (raw !== undefined) {
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < floor) {
        return { problem: `A lead must stay open until cycle ${floor} or later.` }
      }
      expiresCycle = raw
    }
  }
  const stamp = now.toISOString()
  return {
    value: {
      kind: briefer.flow,
      cycle: campaign.cycle,
      ...(team !== undefined ? { team } : {}),
      missionType: input.missionType as string,
      target: target.value!,
      ...where.value,
      summary: summary.value!,
      ...(cleanBasis(input.basis) ? { basis: cleanBasis(input.basis) } : {}),
      ...(typeof input.planStep === 'number' && Number.isInteger(input.planStep) && input.planStep > 0 ? { planStep: input.planStep } : {}),
      ...(targetKind.value ? { targetKind: targetKind.value } : {}),
      ...(isStage(input.stage) && isOrdinary(input as Pick<MissionItem, 'callOut' | 'followOn'>) ? { stage: input.stage } : {}),
      expiresCycle,
      status: 'open',
      createdAt: stamp,
      updatedAt: stamp
    }
  }
}

// open → accepted / declined / cancelled; accepted → complete / cancelled; declined → open (reissued) / cancelled.
// A selected lead can be put back on offer (open) while the team changes its mind before the mission is planned; the
// S-3 Shop offers that only then. A stale lead can only be withdrawn.
export function allowedResponses(item: MissionItem, cycle: number): MissionStatus[] {
  if (isStale(item, cycle)) return ['cancelled']
  // A call-out is answered or left in the S-3 Shop (MissionService.takeCallOut / notTonight), and judged at the close;
  // a follow-on is an order, judged at the close too. Either may be withdrawn.
  if (item.callOut || item.followOn) return item.status === 'open' || item.status === 'accepted' ? ['cancelled'] : []
  switch (item.status) {
    case 'open':
      return ['accepted', 'declined', 'cancelled']
    case 'accepted':
      return item.kind === 'leads' ? ['complete', 'open', 'cancelled'] : ['complete', 'cancelled']
    case 'declined':
      return ['open', 'cancelled']
    default:
      return []
  }
}

export function prepareResponse(
  item: MissionItem,
  status: unknown,
  note: unknown,
  cycle: number,
  now = new Date()
): Checked<Pick<MissionItem, 'status' | 'response' | 'updatedAt'>> {
  if (!allowedResponses(item, cycle).includes(status as MissionStatus)) {
    return { problem: `That ${item.kind === 'leads' ? 'lead' : 'tasking'} cannot be changed that way now.` }
  }
  const response = text(note, 'Note', LIMITS.response, false)
  if ('problem' in response) return response
  if (status === 'declined' && !response.value) {
    return { problem: item.kind === 'leads' ? 'Say why the lead is being passed on.' : 'Give a reason for the pushback.' }
  }
  return { value: { status: status as MissionStatus, response: response.value ?? item.response, updatedAt: now.toISOString() } }
}
