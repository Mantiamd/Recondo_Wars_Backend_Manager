import type { CheckedProposal } from './aiJobs'
import type { DebriefAnswers } from './debriefForm'
import { hourOf, LANDING_QUESTIONS, timeOfDay, type Landing } from './habits'
import { distance, type Point } from './mapSearch'
import { dayOf, wipedOut, type Mission } from './mission'
import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import { placesOf } from './rules'
import { APP_ENTITY_KINDS, find, isGoal, type WorldState } from './world'
import numbers from './landings.json'

// The players' landings, real and feint (the user, 2026-12-21: pilots fly feint insertions to draw the enemy away from
// the real one). The app measures which of them an enemy position was near enough to notice, by the author's rule on
// landings, so a feint works or fails by where it was flown and not by the AI's opinion. The game master then records
// what the enemy saw. **The enemy side is never told a landing was false**: the enemy commander and the planner act on
// beliefs, so a belief that gave it away would make every feint worthless. guardFeints holds that.

export interface EnemyPosition {
  name: string
  grid: string
}

const pointOf = (grid: string): Point | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}

const same = (a: unknown, b: string) => String(a ?? '').toLowerCase() === b.toLowerCase()

// Whether anyone of an instruction could have seen a landing and told of it: the game put it on the ground, and it was
// not killed to the last man.
function couldTell(mission: Mission, doc: ExportDocument | undefined, id: string): boolean {
  const result = doc?.results.get(id)
  if (result && (result.get('spawned') === false || result.get('spawnCount') === 0 || wipedOut(result))) return false
  return !mission.spawns || mission.spawns.instructions.some((s) => s.id === id && s.spawned > 0)
}

// Where the enemy stood on the mission's map: what the mission placed, and the world's own sites and forces there. An
// entity the mission placed counts where the mission put it, or not at all when the game never brought it up.
export function enemyPositions(state: WorldState, mission: Mission, doc: ExportDocument | undefined, mapCount: number): EnemyPosition[] {
  const placed = mission.instructions.filter((i) => i.faction !== '' && !i.scenery && !i.background && !numbers.notPositions.includes(i.type))
  const fielded = new Set(mission.instructions.map((i) => i.entity))
  return [
    ...placed.filter((i) => couldTell(mission, doc, i.id)).flatMap((i) => placesOf(i).map((grid) => ({ name: i.label || i.id, grid }))),
    ...state.entity
      .filter((e) => {
        const v = e.values
        if (v.side !== 'opfor' || fielded.has(e.id) || isGoal(e) || APP_ENTITY_KINDS.includes(String(v.kind))) return false
        if (v.status === 'destroyed' || v.status === 'withdrawn' || v.strength === 'none') return false
        // An entity with no map is on the campaign's only one.
        return same(v.map, mission.map) || (!v.map && mapCount <= 1)
      })
      .map((e) => ({ name: String(e.values.name), grid: String(e.values.grid ?? '') }))
  ].filter((p) => pointOf(p.grid) !== undefined)
}

// Whether the rule on landings judges it: an aircraft came down or hovered. A real landing with no way in given is not
// assumed to be one; a feint always is, unless it says otherwise.
function byAircraft(landing: Landing): boolean {
  const words = landing.method.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean)
  if (words.some((w) => numbers.aircraftWords.includes(w))) return true
  if (words.some((w) => numbers.otherWays.includes(w))) return false
  return landing.use === 'feint' || words.length > 0
}

// How near an enemy had to be to notice a landing at this time.
export function noticeMetres(time: string): number {
  const hour = hourOf(time)
  if (hour !== undefined) return hour >= numbers.nightFrom || hour < numbers.nightTo ? numbers.nightMetres : numbers.dayMetres
  return timeOfDay(time) === 'day' ? numbers.dayMetres : numbers.nightMetres
}

function noticedBy(landing: Landing, positions: EnemyPosition[]): Pick<Landing, 'seenBy'> {
  const at = pointOf(landing.grid)
  if (!at || !byAircraft(landing)) return {}
  const within = noticeMetres(landing.time)
  const near = positions
    .map((p) => ({ name: p.name, metres: Math.round(distance(pointOf(p.grid)!, at)) }))
    .filter((p) => p.metres <= within)
    .sort((a, b) => a.metres - b.metres)
  return { seenBy: near.slice(0, numbers.namesKept) }
}

const keyOf = (l: Landing) => [l.use, l.grid, l.time, l.method].map((x) => x.toLowerCase()).join('|')

// A day's landings with the day and who noticed each. The debrief of a later day starts from the ones given before it
// (landingRows), so one already judged keeps its day and what was found then: the enemy has moved since.
export function judgeLandings(landings: Landing[], earlier: Landing[], day: number, positions: EnemyPosition[]): Landing[] {
  const before = new Map(earlier.map((l) => [keyOf(l), l]))
  return landings.map((l) => before.get(keyOf(l)) ?? { ...l, day, ...noticedBy(l, positions) })
}

// Landings as rows of the debrief's questions, written as a person would type them.
export function landingRows(landings: Landing[]): DebriefAnswers {
  const out: DebriefAnswers = {}
  for (const [id, use] of Object.entries(LANDING_QUESTIONS)) {
    const rows = landings
      .filter((l) => l.use === use)
      .map((l) => ({ ...(l.method ? { method: l.method } : {}), grid: `${l.grid.slice(0, 4)} ${l.grid.slice(4)}`, ...(l.time ? { time: l.time } : {}) }))
    if (rows.length > 0) out[id] = { rows }
  }
  return out
}

const WHAT: Record<Landing['use'], string> = { in: 'the team was put in', out: 'the team was picked up', feint: 'a feint: nobody got on or off' }

// The day's landings as the game master is given them. Never in the enemy commander's request.
export function landingsView(mission: Mission): { landings?: Record<string, unknown>[] } {
  const today = (mission.landings ?? []).filter((l) => l.day === dayOf(mission))
  if (today.length === 0) return {}
  return {
    landings: today.map((l) => ({
      what: WHAT[l.use],
      how: l.method,
      grid: l.grid,
      time: l.time || 'not given',
      ...(l.seenBy ? { noticedByTheEnemy: l.seenBy.length > 0, ...(l.seenBy.length > 0 ? { nearestEnemyPositions: l.seenBy } : {}) } : {})
    }))
  }
}

// The after action report's line: that feints were flown, never whether the enemy took them for real.
export function feintLines(landings: Landing[] | undefined): string[] {
  const n = (landings ?? []).filter((l) => l.use === 'feint').length
  return n === 0 ? [] : [`${n} feint ${n === 1 ? 'landing was' : 'landings were'} flown.`]
}

const LANDING = '(?:landings?|insertions?|extractions?|lzs?|touch-?downs?|hover\\w*|helicopters?|aircraft)'
const GIVEN_AWAY = new RegExp(
  `\\b(?:feint\\w*|false|fake\\w*|decoys?|dummy|sham|diversion\\w*|bogus)\\b[^.]{0,30}\\b${LANDING}\\b|\\b${LANDING}\\b[^.]{0,40}\\b(?:feint\\w*|fake\\w*|decoys?|dummy|sham|diversion\\w*|ruse|trick)\\b`,
  'i'
)
const HAS_GRID = /\b\d{4} ?\d{4}\b/

// Refuses a proposal that would tell the enemy side a landing was false: an enemy belief or its source, or the words
// of an enemy entity (the commander reads its own forces' descriptions). `suspicious` (the unit's feints noticed often
// enough, teamHabits.falseLandings) lets the enemy suspect such tricks in general, naming no place.
export function guardFeints(checked: CheckedProposal[], state: WorldState, suspicious: boolean): CheckedProposal[] {
  return checked.map((p) => {
    const { change } = p
    if (p.problem || !('values' in change) || (change.table !== 'knowledge' && change.table !== 'entity')) return p
    const values = change.values as Record<string, unknown>
    const side = change.op === 'update' ? find(state, change.table, change.id)?.values.side : values.side
    if (side !== 'opfor') return p
    const words = [values.belief, values.source, values.name, values.description].filter((v) => typeof v === 'string').join('. ')
    if (!GIVEN_AWAY.test(words)) return p
    if (suspicious && change.table === 'knowledge' && !values.grid && !HAS_GRID.test(words)) return p
    return { ...p, problem: 'It would tell the enemy that a landing was a feint. The enemy knows only what it saw: an aircraft coming down.' }
  })
}
