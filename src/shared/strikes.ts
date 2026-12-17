import type { CheckedProposal, ProposalChange } from './aiJobs'
import type { NewIntelReport } from './briefing'
import { getGuidance } from './guidance'
import type { ProfileId } from './profiles'
import { targetKind } from './recipes'
import { normalizeGrid } from './rw2/contract'
import { find, GOAL, type WorldRecord, type WorldState } from './world'

// The strike the game master records (docs/MISSION_RECIPES_PROPOSAL.md section 6, build step 6; the user's decisions
// of 16 December 2026): in its world turn the game master may strike one enemy site from the air, by proposing it
// destroyed. The app files the report the team would hear (a Covey FAC's, in MACV-SOG), so the staff can offer a bomb
// damage assessment on it, and a BDA lead is kept only where a struck site lies (`wreckNear`). Only a campaign whose
// profile has `strikes` in its guidance (MACV-SOG, whose BDA assesses them) has strikes; elsewhere a site destroyed
// between missions is applied as before, with no report.

// How far from a BDA lead's grid a struck site may lie.
export const STRIKE_REACH = 300

export interface StrikeGuidance {
  // The intel source the strike is reported under, and its grade.
  source: string
  reliability: NewIntelReport['reliability']
  credibility: NewIntelReport['credibility']
  subject: string
  body: string
}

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
  const strikes = strikesOf(profileId)
  const grid = normalizeGrid(String(entity.values.grid ?? ''))
  const map = String(entity.values.map ?? '')
  if (!strikes || !grid || !map) return undefined
  return { source: strikes.source, reliability: strikes.reliability, credibility: strikes.credibility, map, grid, subject: strikes.subject, body: strikes.body }
}

const pointOf = (grid: string): [number, number] | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10, Number(g.slice(4)) * 10] : undefined
}

// A mission type whose every target kind needs a struck site (the bomb damage assessment): not offered to the staff
// while nothing has been struck, so no lead is asked for only to be set aside.
export const onlyOnAStrike = (type: { targets?: readonly { kind: string }[] }): boolean =>
  (type.targets ?? []).length > 0 && type.targets!.every((t) => targetKind(t.kind)?.needs.includes('wreck'))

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
