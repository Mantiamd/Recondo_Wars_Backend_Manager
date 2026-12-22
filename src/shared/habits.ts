import { firstCycleOf, type Mission } from './mission'
import { mapLabel } from './maps'
import { normalizeGrid } from './rw2/contract'
import habits from './habits.json'

// The players' habits (the user, 2026-12-04, from the campaign design report): where, when and how the unit's teams
// went in and came out, as each team's debrief gave it (`insertionPoints`, `extractionPoints`), kept on the closed
// mission as `Mission.landings`. The enemy learned from exactly this: the same landing zones, the same times. The app
// only counts; the game master is handed the summary and decides what the enemy noticed, and how, and records it as
// an enemy belief through the usual proposals. The enemy commander never sees this summary, only the beliefs.
//
// Feint landings (`feintPoints`; the user, 2026-12-21: more for the pilots to do) are kept beside the real ones and
// never counted as places the unit goes in: nobody did. How often the enemy noticed one is counted apart.

// feint: an aircraft touched down or hovered to deceive the enemy and put nobody in.
export type LandingUse = 'in' | 'out' | 'feint'

export interface Landing {
  use: LandingUse
  // How: helicopter, boat, on foot... as the team wrote it.
  method: string
  // Eight digits.
  grid: string
  // As the team wrote it ("0530", "05:30", "first light").
  time: string
  // The day of the mission it was flown on, so a night out's evaluation is given that day's landings only.
  day?: number
  // The enemy positions near enough to notice it, nearest first (landings.ts): empty when none was, not set when the
  // app does not judge it (a boat, on foot). The enemy's side: for the game master only, never a player view.
  seenBy?: { name: string; metres: number }[]
}

export const LANDINGS_KEPT = 24

// The debrief questions the landings are read from, and what each one's rows are.
export const LANDING_QUESTIONS: Record<string, LandingUse> = { insertionPoints: 'in', feintPoints: 'feint', extractionPoints: 'out' }

// The landing points of one debrief's answers: rows of those questions with a grid.
export function landingsFrom(answers: Record<string, { rows?: Record<string, string | number>[] } | undefined>): Landing[] {
  const rows = (id: string, use: LandingUse): Landing[] =>
    (answers[id]?.rows ?? []).flatMap((r) => {
      const grid = normalizeGrid(String(r.grid ?? ''))
      return grid ? [{ use, method: String(r.method ?? '').slice(0, 60), grid, time: String(r.time ?? '').slice(0, 30) }] : []
    })
  return Object.entries(LANDING_QUESTIONS).flatMap(([id, use]) => rows(id, use)).slice(0, LANDINGS_KEPT)
}

// The hour of a written time: "0530", "05:30", "0530H", "0530hrs"; never a year ("1968": no minute above 59).
export function hourOf(time: string): number | undefined {
  const m = time.match(/(?:^|\D)(\d{1,2}):?(\d{2})(?!\d)/)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined
  return Number(m[1])
}

export type TimeOfDay = 'first light' | 'day' | 'last light' | 'night'

// The time of day a written time falls in, by its hour; words the team may have written instead are read too.
export function timeOfDay(time: string): TimeOfDay | undefined {
  const t = time.toLowerCase()
  if (/first light|dawn|sunrise|bmnt/.test(t)) return 'first light'
  if (/last light|dusk|sunset|eent/.test(t)) return 'last light'
  if (/night|midnight/.test(t)) return 'night'
  const hour = hourOf(t)
  if (hour === undefined) return undefined
  const bands = habits.timesOfDay
  if (hour >= bands.firstLight[0]! && hour < bands.firstLight[1]!) return 'first light'
  if (hour >= bands.lastLight[0]! && hour < bands.lastLight[1]!) return 'last light'
  if (hour >= bands.firstLight[1]! && hour < bands.lastLight[0]!) return 'day'
  return 'night'
}

const point = (grid: string): [number, number] => [Number(grid.slice(0, 4)) * 10 + 5, Number(grid.slice(4)) * 10 + 5]

export interface HabitPlace {
  map: string
  // The grid of its newest use.
  grid: string
  uses: { mission: number; use: LandingUse; method: string; timeOfDay?: TimeOfDay }[]
  summary: string
}

export interface TeamHabits {
  // How many of the unit's finished missions were looked at.
  missions: number
  // Landing points used on more than one of them, within `sameSpotMetres` of each other on the same map.
  places: HabitPlace[]
  // Times of day the unit keeps to.
  patterns: string[]
  // Said once the enemy has noticed feint landings on enough of those missions to wonder about them (habits.json).
  falseLandings?: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const mostOf = <T>(items: T[]): [T, number] | undefined => {
  const counts = new Map<T, number>()
  for (const i of items) counts.set(i, (counts.get(i) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]
}

// The unit's habits over its last finished missions (all teams: the enemy watches the unit, not one team), on the
// given maps, or every map. A mission of several days counts once.
export function teamHabits(all: Mission[], maps?: readonly string[]): TeamHabits {
  const onMap = (m: string) => !maps || maps.some((x) => x.toLowerCase() === m.toLowerCase())
  const closed = all.filter((m) => m.status === 'closed' && !m.ron && onMap(m.map)).sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))
  const recent = closed.slice(0, habits.missionsRemembered)
  const places: (Omit<HabitPlace, 'summary'> & { at: [number, number] })[] = []
  for (const mission of recent) {
    for (const l of mission.landings ?? []) {
      if (l.use === 'feint') continue
      const at = point(l.grid)
      const near = places.find((p) => p.map === mission.map && Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) <= habits.sameSpotMetres)
      const use = { mission: firstCycleOf(mission), use: l.use, method: l.method, ...(timeOfDay(l.time) ? { timeOfDay: timeOfDay(l.time) } : {}) }
      if (near) near.uses.push(use)
      else places.push({ map: mission.map, grid: l.grid, at, uses: [use] })
    }
  }
  const repeated = places
    .filter((p) => new Set(p.uses.map((u) => u.mission)).size > 1)
    .map(({ at: _at, ...p }) => {
      const missions = new Set(p.uses.map((u) => u.mission)).size
      const ins = p.uses.filter((u) => u.use === 'in').length
      const outs = p.uses.length - ins
      const how = [...new Set(p.uses.map((u) => u.method.toLowerCase()).filter(Boolean))]
      const when = mostOf(p.uses.flatMap((u) => (u.timeOfDay ? [u.timeOfDay] : [])))
      const used = [ins > 0 ? `${plural(ins, 'insertion')}` : '', outs > 0 ? `${plural(outs, 'extraction')}` : ''].filter(Boolean).join(' and ')
      const summary =
        `The point at ${p.grid.slice(0, 4)} ${p.grid.slice(4)} on ${mapLabel(p.map)} was used on ${missions} of the unit's last ${recent.length} missions (${used})` +
        `${how.length > 0 ? `, by ${how.join(' and ')}` : ''}${when && when[1] > 1 ? `, ${when[1] === p.uses.length ? 'each time' : `${when[1]} times`} at ${when[0]}` : ''}.`
      return { ...p, summary }
    })
    .sort((a, b) => b.uses.length - a.uses.length)

  const patterns: string[] = []
  for (const use of ['in', 'out'] as const) {
    const times = recent.flatMap((m) => {
      const first = (m.landings ?? []).find((l) => l.use === use)
      const band = first ? timeOfDay(first.time) : undefined
      return band ? [band] : []
    })
    const top = mostOf(times)
    if (top && times.length >= habits.patternAtLeast && top[1] / times.length >= habits.patternShare) {
      patterns.push(`${top[1]} of the unit's last ${times.length} ${use === 'in' ? 'insertions' : 'extractions'} with a time given were at ${top[0]}.`)
    }
  }
  // Only the ones it noticed: a feint nobody saw teaches the enemy nothing.
  const noticed = recent.map((m) => (m.landings ?? []).filter((l) => l.use === 'feint' && (l.seenBy ?? []).length > 0).length).filter((n) => n > 0)
  const falseLandings =
    noticed.length >= habits.feintMissionsAtLeast
      ? `On ${noticed.length} of the unit's last ${recent.length} missions the enemy noticed a landing that put nobody in (${plural(noticed.reduce((a, b) => a + b, 0), 'such landing')} in all).`
      : undefined
  return { missions: recent.length, places: repeated, patterns, ...(falseLandings ? { falseLandings } : {}) }
}

// The part of a game master's request that carries the habits: left out when there is nothing repeated.
export const habitsView = (
  h: TeamHabits | undefined
): { teamHabits?: { missionsLookedAt: number; places: { map: string; grid: string; summary: string }[]; patterns: string[]; falseLandings?: string } } =>
  h && (h.places.length > 0 || h.patterns.length > 0 || h.falseLandings)
    ? { teamHabits: { missionsLookedAt: h.missions, places: h.places.map((p) => ({ map: p.map, grid: p.grid, summary: p.summary })), patterns: h.patterns, ...(h.falseLandings ? { falseLandings: h.falseLandings } : {}) } }
    : {}
