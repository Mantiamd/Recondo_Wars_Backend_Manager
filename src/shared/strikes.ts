import type { CheckedProposal, ProposalChange } from './aiJobs'
import type { NewIntelReport } from './briefing'
import type { DebriefAnswers } from './debriefForm'
import { getGuidance } from './guidance'
import type { ProfileId } from './profiles'
import { targetKind, type KindLookups, type MissionTarget } from './recipes'
import { normalizeGrid } from './rw2/contract'
import { squareOf } from './squares'
import { find, GOAL, type WorldRecord, type WorldState } from './world'

// The strike the game master records (docs/MISSION_RECIPES_PROPOSAL.md section 6, build step 6; the user's decisions
// of 16 December 2026): in its world turn the game master may strike one enemy site from the air, by proposing it
// destroyed. The app files the report the team would hear (a Covey FAC's, in MACV-SOG), so the staff can offer a bomb
// damage assessment on it, and a BDA lead is kept only where a struck site lies (`wreckNear`). Only a campaign whose
// profile has `strikes` in its guidance (MACV-SOG, whose BDA assesses them) has strikes; elsewhere a site destroyed
// between missions is applied as before, with no report.
//
// The strikes the team calls in itself (the user, 27 December 2026: the players fly them, or RETRO Fire Support does):
// the team says where in its night's report or its debrief, whether or not anything was hit. The app files the same
// Covey report for each and has the team assess the damage the day after (MissionService.assessTomorrow, assessNext), whatever came
// of the strike: finding out is what a bomb damage assessment is for. So nothing the players' side is given, the staff
// included, may say whether a strike hit.

// How far from a BDA lead's grid a struck site may lie.
export const STRIKE_REACH = 300

export interface StrikeGuidance {
  // The intel source the strike is reported under, and its grade.
  source: string
  reliability: NewIntelReport['reliability']
  credibility: NewIntelReport['credibility']
  subject: string
  body: string
  // The bomb damage assessment the app itself gives the team after a strike it called in: its mission type and target
  // kind, and its words. {squares} is where, by 1 km square.
  assess: { missionType: string; targetKind: string; target: string; summary: string; targetSeveral: string; summarySeveral: string }
}

// The debrief question the team gives its own strikes in (guidance/<profile>.json, asked at a night's report too).
export const STRIKE_QUESTION = 'airStrikes'

// An air strike the team called in, as it gave it: kept on the mission's day (Mission.strikes). `report` is the intel
// report the app filed for it, which is how a bomb damage assessment resting on that report is known to be of it.
export interface CalledStrike {
  grid: string
  what?: string
  time?: string
  report?: number
}

// The strikes a debrief or a night's report gave. `unread` is how many rows have no grid that can be read: a strike with
// no place can never be assessed, so the team is asked for it rather than the row dropped.
export function strikesFrom(answers: DebriefAnswers): { strikes: CalledStrike[]; unread: number } {
  const rows = answers[STRIKE_QUESTION]?.rows ?? []
  const strikes = rows.flatMap((r): CalledStrike[] => {
    const grid = normalizeGrid(String(r.grid ?? ''))
    return grid ? [{ grid, ...(r.method ? { what: String(r.method) } : {}), ...(r.time ? { time: String(r.time) } : {}) }] : []
  })
  return { strikes, unread: rows.length - strikes.length }
}

// The bomb damage assessment the app gives the team of the strikes it called in, ready for prepareFollowOn or
// prepareMission: where by 1 km square in its words, the first strike's grid as its own, and resting on their reports.
// Undefined in a profile that has none.
export function assessmentOf(profileId: ProfileId, map: string, strikes: readonly CalledStrike[]): Record<string, unknown> | undefined {
  const words = strikesOf(profileId)?.assess
  if (!words || strikes.length === 0) return undefined
  const squares = [...new Set(strikes.map((s) => squareOf(s.grid) ?? ''))].filter(Boolean)
  const where = squares.length === 1 ? `grid square ${squares[0]}` : `grid squares ${squares.slice(0, -1).join(', ')} and ${squares.at(-1)}`
  const several = strikes.length > 1
  return {
    missionType: words.missionType,
    targetKind: words.targetKind,
    target: several ? words.targetSeveral : words.target,
    summary: (several ? words.summarySeveral : words.summary).replace('{squares}', where),
    map,
    grid: strikes[0]!.grid,
    basis: strikes.flatMap((s) => (s.report !== undefined ? [s.report] : []))
  }
}

// The day's own strikes as the game master is given them. Never in the enemy commander's request: what the enemy knows
// of a strike is what it felt, recorded as its belief.
export const strikesView = (mission: { strikes?: CalledStrike[] }): { airStrikesTheTeamCalledIn?: Record<string, unknown>[] } =>
  (mission.strikes ?? []).length === 0 ? {} : { airStrikesTheTeamCalledIn: mission.strikes!.map((s) => ({ what: s.what || 'air strike', grid: s.grid, time: s.time || 'not given' })) }

// Whether two rows are the same strike given twice (the last debrief repeating the night's report): the same place, kind
// and time. A second strike on the same place at another time is one of its own.
export const sameStrike = (a: CalledStrike, b: CalledStrike): boolean => a.grid === b.grid && (a.time ?? '') === (b.time ?? '') && (a.what ?? '').toLowerCase() === (b.what ?? '').toLowerCase()

export const strikesOf = (profileId: ProfileId): StrikeGuidance | undefined => getGuidance(profileId).strikes

// Kinds of enemy record never struck: a goal is the enemy's aim, a character a person, a wreck already what is left.
const NEVER_STRUCK = [GOAL, 'character', 'wreck']

// Whether a world turn's change is a strike: an enemy site or force, standing now, proposed destroyed, in a campaign
// that has strikes.
export function isStrike(profileId: ProfileId, job: string, change: ProposalChange, state: WorldState): boolean {
  if (job !== 'advanceWorld' || !strikesOf(profileId)) return false
  if (change.op !== 'update' || change.table !== 'entity' || change.values.status !== 'destroyed') return false
  const entity = find(state, 'entity', change.id)
  return entity !== undefined && entity.values.side === 'opfor' && entity.values.status !== 'destroyed' && !NEVER_STRUCK.includes(String(entity.values.kind))
}

// The world turn's strikes held to their limits: never on a night turn (the night after a team's day is the enemy's
// answer to it), never on a site a mission not yet closed is built on, and at most one a turn. Returns the proposals
// with a problem set on any strike past them.
export function strikeLimits(profileId: ProfileId, checked: CheckedProposal[], state: WorldState, opts: { night: boolean; inPlay: ReadonlySet<number> }): CheckedProposal[] {
  let struck = 0
  return checked.map((p) => {
    if (p.problem || !isStrike(profileId, 'advanceWorld', p.change, state)) return p
    const id = (p.change as { id: number }).id
    const problem = opts.night
      ? 'A strike from the air is made in a full turn between missions, never on the night after a team’s day.'
      : opts.inPlay.has(id)
        ? 'It strikes a site a mission still in play is built on; strike it once that mission is over.'
        : struck > 0
          ? 'Only one strike from the air is made in a turn.'
          : undefined
    if (!problem) struck += 1
    return problem ? { ...p, problem } : p
  })
}

// The report the team hears of a strike: where, by its grid (the players are given its square), and never what was
// struck or what is left.
export function strikeReport(profileId: ProfileId, entity: WorldRecord): NewIntelReport | undefined {
  return strikeReportAt(profileId, String(entity.values.map ?? ''), String(entity.values.grid ?? ''))
}

// The same report for a place: a strike the team called in is reported in the same words, hit or not.
export function strikeReportAt(profileId: ProfileId, map: string, at: string): NewIntelReport | undefined {
  const strikes = strikesOf(profileId)
  const grid = normalizeGrid(at)
  if (!strikes || !grid || !map) return undefined
  return { source: strikes.source, reliability: strikes.reliability, credibility: strikes.credibility, map, grid, subject: strikes.subject, body: strikes.body }
}

const pointOf = (grid: string): [number, number] | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10, Number(g.slice(4)) * 10] : undefined
}

// Whether two grids lie within STRIKE_REACH of each other.
export function withinStrike(a: string, b: string): boolean {
  const [p, q] = [pointOf(a), pointOf(b)]
  return p !== undefined && q !== undefined && Math.hypot(p[0] - q[0], p[1] - q[1]) <= STRIKE_REACH
}

// Whether the team called a strike in within STRIKE_REACH of a grid on a map (MissionService.strikesCalled).
export const calledNear = (called: readonly { map: string; grid: string }[], map: string, grid: string): boolean =>
  called.some((s) => s.map.toLowerCase() === map.toLowerCase() && withinStrike(s.grid, grid))

// The kind a bomb damage assessment at this grid is really of, whichever of its type's kinds the staff named: of a strike
// the team called in wherever one was, hit or not, and otherwise of a struck site. The staff and the players know only
// that a strike went in, so the kind must never show whether it left a wreck.
export function assessedKind(kind: string, targets: readonly MissionTarget[], grid: string | undefined, lookups: KindLookups): string {
  const needs = targetKind(kind)?.needs ?? []
  if (!grid || !needs.some((n) => n === 'wreck' || n === 'strike')) return kind
  const of = (need: 'wreck' | 'strike') => targets.find((t) => targetKind(t.kind)?.needs.includes(need))?.kind
  if (lookups.strike?.(grid) === true) return of('strike') ?? kind
  return needs.includes('strike') && lookups.wreck?.(grid) === true ? (of('wreck') ?? kind) : kind
}

// A mission type whose every target kind needs a strike (the bomb damage assessment): not offered to the staff while
// nothing has been struck, so no lead is asked for only to be set aside.
export const onlyOnAStrike = (type: { targets?: readonly { kind: string }[] }): boolean =>
  (type.targets ?? []).length > 0 && type.targets!.every((t) => targetKind(t.kind)?.needs.some((n) => n === 'wreck' || n === 'strike'))

// Whether anything has been struck anywhere: a wreck site, or an enemy record destroyed.
export const anyStruck = (state: WorldState): boolean =>
  state.entity.some((e) => e.values.kind === 'wreck' || (e.values.side === 'opfor' && e.values.status === 'destroyed' && !NEVER_STRUCK.includes(String(e.values.kind))))

// Whether a struck site lies within STRIKE_REACH of a grid on a map: a wreck site, or an enemy record destroyed.
export function wreckNear(state: WorldState, map: string, grid: string): boolean {
  const at = pointOf(grid)
  if (!at) return false
  return state.entity.some((e) => {
    const struck = e.values.kind === 'wreck' || (e.values.side === 'opfor' && e.values.status === 'destroyed' && !NEVER_STRUCK.includes(String(e.values.kind)))
    if (!struck || String(e.values.map ?? '').toLowerCase() !== map.toLowerCase()) return false
    const p = pointOf(String(e.values.grid ?? ''))
    return p !== undefined && Math.hypot(p[0] - at[0], p[1] - at[1]) <= STRIKE_REACH
  })
}
