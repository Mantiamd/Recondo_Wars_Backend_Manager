import { remainsView, type FallenSaid, type RemainsTruth } from './remains'
import type { PlaceForAi } from './terrainNames'
import { isExcluded } from './assets'
import { cleanForecast, dayOf, FORECAST_DAYS, readClockTime, WEATHER_LABELS, withWeather, type ForecastDay } from './mission'
import { assetsFor } from './assets'
import type { CampaignAssets } from './assets/campaign'
import { storyView, type AiRequest, type AiTool, type GmStory } from './aiJobs'
import type { MapProbe } from './mapLibrary'
import { alongPath, gridOf, type ChainStop, type RoadChain, type RoadChainOptions, type ClearSpot, type Ring, type FieldRow, type FlatSite, type OffRoadSpot, type Point, type Route, type SquareSummary } from './mapSearch'
import type { IntelReport, MissionItem } from './briefing'
import { choiceLabel, getGuidance } from './guidance'
import { cardView, compositionById, compositionFields, compositionsFor, compositionsIn, fitsSystem, GENERIC_COMPOSITION, SITE_GAP, usableBy, type Composition } from './compositions'
import catalog from './missionCatalog.json'
import type { ProfileId } from './profiles'
import { forbiddenSystems, isObjective, type RuleHistory } from './rules'
import { baseProblem, insideBase, keptFromBases, outOfBases, spreadOf } from './homeBases'
import { beliefsHeld, learnedOn } from './beliefs'
import { newInstruction, type Mission } from './mission'
import { ideasView } from './ideas'
import { missingText, targetForPlanner, type WantedTarget } from './leadTarget'
import { acrossTheEdges, joinedMapsView } from './mapLayout'
import prompts from './prompts.json'
import { normalizeGrid } from './rw2/contract'
import { systemFor, type SettingValue } from './rw2/registry'
import { authorSettings, guidanceFor, supplementSettings } from './systemGuidance'
import { aaGunsOf, gunSites, STATIC_DEFENSE } from './staticDefense'
import { castView, withDraft, type CastEntry, type Character } from './cast'
import { answerSchema, answersOf, answersView, applyAnswers, conversationOf, type DraftedAnswers, type DraftedInformant, type DraftedStage } from './answers'
import type { PastMission } from './variety'
import { find, isGoal, type WorldState } from './world'
import { mainWreck } from './aftermath'
import type { CompositionObject } from './compositions'
import { partialWrecksOf, partlyDestroyedView, partOfStandingSite, withPartialWrecks, wreckageFor, wreckScenery, wreckView, type RoadsidePlacer } from './wreckSites'

// The mission drafting job. The user says what they want; the model decides what goes into the mission and
// where, looking at the map through tools as it works; the answer becomes a draft on the Operations screen for
// the user to review, change and send. The model chooses placements and never difficulty (decision B16).

// The systems the model may draft, with the registry's own description of each.
export const DRAFTABLE = catalog.systems.flatMap((entry) => {
  const system = systemFor('instruction', entry.id)
  return system ? [{ id: entry.id, label: system.label, what: system.description.split('. ').slice(0, 2).join('. '), placement: entry.placement, usesTroops: system.settings.some((s) => /classname/i.test(s.key)), takesTarget: system.settings.some((s) => s.key === 'targetGrid'), ...(answersOf(entry.id).length > 0 ? { answers: answersOf(entry.id) } : {}) }] : []
})

// The systems the model may draft in a campaign of this profile: the list above, less any the author's rules forbid
// now, given what earlier missions showed.
// The Generic Composition is offered beside them unless the system it is built as is forbidden.
const GENERIC_SITE = { id: GENERIC_COMPOSITION.id, label: GENERIC_COMPOSITION.label, what: GENERIC_COMPOSITION.what, placement: GENERIC_COMPOSITION.placement, usesTroops: false, takesTarget: false }
export const draftableFor = (profileId?: ProfileId, history?: RuleHistory) => {
  const forbidden = profileId ? forbiddenSystems(profileId, history) : []
  return [...DRAFTABLE, ...(DRAFTABLE.some((s) => s.id === GENERIC_COMPOSITION.builtAs) ? [GENERIC_SITE] : [])].filter(
    (s) => !forbidden.includes(s.id === GENERIC_SITE.id ? GENERIC_COMPOSITION.builtAs : s.id) && !isExcluded(s.id)
  )
}

// Whether some enemy faction of the campaign fields a system: one every faction has switched off (unusedSystems) is
// not offered to the planner, and an instruction drafted for it anyway goes to a faction that does, or is left out.
const fielded = (assets: CampaignAssets, id: string): boolean => {
  const type = id === GENERIC_COMPOSITION.id ? GENERIC_COMPOSITION.builtAs : id
  return assets.length === 0 || assets.some((f) => !f.unusedSystems.includes(type))
}

const HVT = 'hvt'
const PHOTOGRAPH = 'photograph'
const BOAT_ROUTE = 'boatRoute'
const CIVILIAN_BOATS = 'waterwayAmbience'
const CIVILIANS = 'civilianActivity'

// A Boat Route comes in from the map edge and goes out by it (the user, 13 December 2026: a patrol that starts and ends
// mid-map appears and vanishes in sight of the players). A start or end the planner left empty, or gave as "edge", is
// set to the border water the boats reach along the water from its first or last waypoint (MapTools.edgeWater), clear
// of the players' bases (`accept`), the end by another exit than the start where one is not much further; steeredRoute
// then lays the leg to it along the water (RW_2's own "edge" steers straight, across land if need be). A start or end
// the planner gave as a grid is kept. When an open end's water joins no edge (a canal that goes nowhere), the route is
// left out (`fatal`), since its boats would appear or vanish where they are seen. So is one whose water does not run
// unbroken from its start through its waypoints to its end (`path`, waterLength), since RW_2 would steer its boats
// across the land between (the user, 23 December 2026); a grid at the edge the planner gave that is off that water is
// first replaced by the app's own. One with no waypoints goes by its grid, not straight from edge to edge.
export type EdgeWaterLookup = (from: Point, accept?: (p: Point) => boolean, avoid?: Point) => { pos: Point } | undefined
// How near the map edge a Boat Route's start or end grid must be to be kept as the planner gave it.
const EDGE_GRID = 100

// How far apart two legs of a boat's way may meet and still be one stretch of water (metres).
const WATER_GAP = 60

// How long a boat's way through these stops is, or undefined when it is not one unbroken stretch of water: `path` joins
// the water nearest both its ends together, which can be another waterway hundreds of metres from a point on a closed
// canal, and RW_2 steers its boats straight over the land between. The map draws a wide river as several lines, so a
// longer gap is no break where all of it is water (`isWater`).
function waterLength(stops: Point[], path: (from: Point, to: Point) => Point[] | undefined, isWater?: (p: Point) => boolean): number | undefined {
  const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const broken = (a: Point, b: Point) => gap(a, b) > WATER_GAP && !(isWater && [a, ...alongPath([a, b], 10)].every(isWater))
  let length = 0
  let at = stops[0]!
  for (let i = 1; i < stops.length; i++) {
    if (gap(stops[i - 1]!, stops[i]!) < 1) continue
    const leg = path(stops[i - 1]!, stops[i]!)
    if (!leg || leg.length < 2 || broken(at, leg[0]!)) return undefined
    length += gap(at, leg[0]!)
    for (let k = 1; k < leg.length; k++) length += gap(leg[k - 1]!, leg[k]!)
    at = leg.at(-1)!
  }
  return broken(at, stops.at(-1)!) ? undefined : length
}

export function edgeEnds(drafted: DraftedAnswers, grid: string, edge: EdgeWaterLookup, accept?: (p: Point) => boolean, worldSize?: number, path?: (from: Point, to: Point) => Point[] | undefined, isWater?: (p: Point) => boolean): { answers: DraftedAnswers } | { fatal: string } {
  const way = (drafted.waypoints ?? []).flatMap((w) => (gridToPoint(w) ? [gridToPoint(w)!] : []))
  const at = gridToPoint(grid)
  // Open: empty, "edge", or a grid away from the map edge (the planner often repeats its first or last waypoint there,
  // which is just where the boats would appear or vanish). A grid within EDGE_GRID metres of the edge is kept.
  const open = (t?: string | null) => {
    const text = (t ?? '').trim()
    if (['', 'edge'].includes(text)) return true
    const p = gridToPoint(text)
    return p !== undefined && worldSize !== undefined && Math.min(p[0], p[1], worldSize - p[0], worldSize - p[1]) > EDGE_GRID
  }
  const stops = way.length > 0 ? way : at ? [at] : []
  const set = (isOpen: typeof open): { answers: DraftedAnswers } | { fatal: string } => {
    const answers: DraftedAnswers = { ...drafted, ...(way.length === 0 && at ? { waypoints: [normalizeGrid(grid)!], haltAt: [] } : {}) }
    let startAt: Point | undefined
    for (const end of [
      { key: 'startGrid' as const, from: stops[0], word: 'start' },
      { key: 'endGrid' as const, from: stops.at(-1), word: 'end' }
    ]) {
      if (!isOpen(drafted[end.key]) || !end.from) continue
      const found = edge(end.from, accept, end.key === 'endGrid' ? startAt : undefined)
      if (!found) return { fatal: `the water at its ${end.word} joins no map edge clear of the players' bases, so its boats would ${end.word === 'start' ? 'appear' : 'vanish'} where they can be seen` }
      if (end.key === 'startGrid') startAt = found.pos
      answers[end.key] = gridOf(found.pos)
    }
    const line = [gridToPoint(answers.startGrid ?? ''), ...stops, gridToPoint(answers.endGrid ?? '')]
    if (path && line.every((p) => p !== undefined) && waterLength(line as Point[], path, isWater) === undefined)
      return { fatal: 'its water does not run unbroken from the map edge through its waypoints and out again, so its boats would be steered across land' }
    return { answers }
  }
  const out = set(open)
  const given = !open(drafted.startGrid) || !open(drafted.endGrid)
  if (!('fatal' in out) || !given) return out
  const own = set(() => true)
  return 'fatal' in own ? out : own
}

// Civilian boats (Waterway Ambience) pass through the map the same way (the user, 23 December 2026: they started and
// ended mid-map). RW_2 has no start or end for them: a lane starts at its grid, which is also the centre of the trigger
// that sets the boats off. So the lane's grid becomes the border water the planner's grid reaches, the planner's grid
// its first waypoint, and the border water its last waypoint reaches the end of it, every leg laid along the water; the
// trigger is widened by as far as the grid moved (`widen`), so it still covers all the ground it covered. The boats go
// through once, so a loop is not kept. RW_2 skips a lane that enters a players' base, however short the stretch, so one
// that would (`blocked`) stays as planned, as does one whose water joins no map edge: civilians on a closed canal have
// nowhere else to be. `kept` says why.
export function edgeLane(
  drafted: DraftedAnswers,
  grid: string,
  edge: EdgeWaterLookup,
  path: (from: Point, to: Point) => Point[] | undefined,
  blocked: (p: Point) => boolean = () => false,
  isWater?: (p: Point) => boolean
): { grid: string; end: string; waypoints: string[]; haltAt: number[]; widen: number } | { kept: string } | undefined {
  const at = gridToPoint(grid)
  const way = (drafted.waypoints ?? []).map((w) => normalizeGrid(w))
  // A lane the planner did not lay out in full is left to applyAnswers to report.
  if (!at || way.length === 0 || way.some((w) => w === undefined)) return undefined
  const clear = (p: Point) => !blocked(p)
  const last = gridToPoint(way.at(-1)!)!
  // The planner's grid becomes a waypoint, unless it was given as the first one already.
  const own = normalizeGrid(grid)!
  const shift = way[0] === own ? 0 : 1
  const planned = [...(shift ? [own] : []), ...(way as string[])].map((g) => gridToPoint(g)!)
  // The exit nearest one end can lie past the other, and the boats would turn round to it: both ways of choosing the
  // two are tried. In by one exit and out by another comes first, then the shorter way through.
  const nearIn = edge(at, clear)
  const nearOut = edge(last, clear)
  if (!nearIn || !nearOut) return { kept: "its water joins no map edge clear of the players' bases" }
  const pairs = [[nearIn, edge(last, clear, nearIn.pos)], [edge(at, clear, nearOut.pos), nearOut]].flatMap(([a, b]) => {
    const length = a && b ? waterLength([a.pos, ...planned, b.pos], path, isWater) : undefined
    return length === undefined ? [] : [{ from: a!, to: b!, length }]
  })
  if (pairs.length === 0) return { kept: 'its water does not run unbroken to the map edge' }
  const sameExit = (x: { from: { pos: Point }; to: { pos: Point } }) => Number(Math.hypot(x.from.pos[0] - x.to.pos[0], x.from.pos[1] - x.to.pos[1]) < 300)
  const { from, to } = pairs.sort((a, b) => sameExit(a) - sameExit(b) || a.length - b.length)[0]!
  const start = gridOf(from.pos)
  const end = gridOf(to.pos)
  const laid = steeredAlong(start, [...(shift ? [own] : []), ...(way as string[]), end], (drafted.haltAt ?? []).filter((n) => n >= 1 && n <= way.length).map((n) => n + shift), path)
  if (!laid) return { kept: 'no way along the water to the map edge was found' }
  // Checked the way RW_2 does (fn_hbPathOutside): each point and every 25 m between them.
  const line = [start, ...laid.waypoints].map((g) => gridToPoint(g)!)
  if ([line[0]!, ...alongPath(line, 25)].some(blocked)) return { kept: "the way to the map edge runs through a players' base, where RW_2 lets no boat pass" }
  return { grid: start, end, waypoints: laid.waypoints, haltAt: laid.haltAt, widen: Math.ceil(Math.hypot(from.pos[0] - at[0], from.pos[1] - at[1])) }
}

// The site a Photograph stands on when the planner named none that fits: without one RW_2 puts up its own default
// target, a lone bulldozer (the user, 13 December 2026). The one this entity was last given, when it fits; otherwise
// one of the intact compositions with a target that fit a Photograph in this campaign, at random. Undefined when none.
export function photographSite(assets: CampaignAssets, profileId: ProfileId | undefined, lastSite: string | undefined, random: () => number): Composition | undefined {
  const all = compositionsFor(PHOTOGRAPH, assets.map((f) => f.faction), profileId).filter((c) => c.state === 'intact' && (c.targets ?? []).length > 0)
  return all.find((c) => c.id === lastSite) ?? (all.length > 0 ? all[Math.min(all.length - 1, Math.floor(random() * all.length))] : undefined)
}

// --- Map tools ---------------------------------------------------------------------------------------------------

// Arma's 8-digit grid names a 10 m square; its centre is the position.
export function gridToPoint(grid: string): Point | undefined {
  const digits = normalizeGrid(grid)
  return digits ? [Number(digits.slice(0, 4)) * 10 + 5, Number(digits.slice(4)) * 10 + 5] : undefined
}

// For a system RW_2 steers straight from point to point (missionCatalog steersStraight): the planner's waypoints with
// each leg, from the start grid on, laid along the water path between its ends, a point at least every stepMetres and
// at every bend, so no leg cuts across land. A leg with no path is left straight. A planner's point more than 15 m off
// the water is replaced by where the path meets the water, so the hop to it does not cross land either. With loop, the
// way back from the last point to the start is laid too (RW_2 closes a loop straight to the start). Pause points
// (haltAt, counted from 1) are moved with their waypoints. Undefined when nothing changes.
export function steeredAlong(start: string, waypoints: string[], haltAt: number[], path: (from: Point, to: Point) => Point[] | undefined, loop = false): { waypoints: string[]; haltAt: number[]; legsLaid: number } | undefined {
  const step = catalog.steersStraight.stepMetres
  const ends = [start, ...waypoints].map((w) => gridToPoint(w))
  if (ends.some((p) => p === undefined) || waypoints.length === 0) return undefined
  const out: string[] = []
  const placeOf: number[] = []
  let legsLaid = 0
  const close = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 15
  for (let i = 1; i < ends.length; i++) {
    const way = path(ends[i - 1]!, ends[i]!)
    if (way && way.length >= 2) {
      legsLaid++
      // From a point off the water, first to where the path meets it.
      if (!close(way[0]!, ends[i - 1]!)) out.push(gridOf(way[0]!))
      // Every point of the path is kept, however close: the short ones are the bends.
      for (const p of alongPath(way, step).slice(0, -1)) out.push(gridOf(p))
      out.push(close(way.at(-1)!, ends[i]!) ? normalizeGrid(waypoints[i - 1]!)! : gridOf(way.at(-1)!))
    } else out.push(normalizeGrid(waypoints[i - 1]!)!)
    placeOf[i] = out.length
  }
  if (loop) {
    const back = path(gridToPoint(out.at(-1)!)!, ends[0]!)
    if (back && back.length >= 2) {
      legsLaid++
      for (const p of alongPath(back, step).slice(0, -1)) out.push(gridOf(p))
    }
  }
  if (legsLaid === 0) return undefined
  // The same grid twice in a row is kept once; each point's number in the shorter list, for the pause points.
  const kept: string[] = []
  const number: number[] = []
  out.forEach((g, k) => {
    if (k === 0 || g !== out[k - 1]) kept.push(g)
    number[k + 1] = kept.length
  })
  return { waypoints: kept, haltAt: haltAt.filter((n) => placeOf[n] !== undefined).map((n) => number[placeOf[n]!]!), legsLaid }
}

// steeredAlong for a drafted route, from where RW_2 starts it to where it ends it. A Boat Route starts at its startGrid
// (or on the water nearest grid when that is empty) and ends at its endGrid, so the legs to and from those are laid
// too, the end itself staying the planner's. A start at the map edge is RW_2's own (the nearest edge water to the first
// waypoint), so that first leg is left as it is. Waterway Ambience has neither and starts at grid (edgeLane
// takes it to the map edge).
export function steeredRoute(grid: string, drafted: DraftedAnswers, path: (from: Point, to: Point) => Point[] | undefined): { waypoints: string[]; haltAt: number[]; legsLaid: number } | undefined {
  const way = drafted.waypoints ?? []
  const halt = drafted.haltAt ?? []
  const startText = (drafted.startGrid ?? '').trim()
  const endText = (drafted.endGrid ?? '').trim()
  const endGrid = endText !== '' && endText !== 'edge' && gridToPoint(endText) ? endText : undefined
  const list = endGrid ? [...way, endGrid] : way
  const dropEnd = (r: { waypoints: string[]; haltAt: number[]; legsLaid: number }) => (endGrid ? { ...r, waypoints: r.waypoints.slice(0, -1) } : r)
  if (startText === 'edge') {
    if (list.length < 2) return undefined
    const rest = steeredAlong(list[0]!, list.slice(1), halt.filter((n) => n > 1).map((n) => n - 1), path, drafted.loop === true)
    if (!rest) return undefined
    return dropEnd({ waypoints: [normalizeGrid(list[0]!)!, ...rest.waypoints], haltAt: [...(halt.includes(1) ? [1] : []), ...rest.haltAt.map((n) => n + 1)], legsLaid: rest.legsLaid })
  }
  const start = startText !== '' && gridToPoint(startText) ? startText : grid
  const laid = steeredAlong(start, list, halt, path, drafted.loop === true)
  return laid && dropEnd(laid)
}

// Checks a chain of stops RW_2 drives between on the roads (MapTools.roadChain); undefined when the map is not known.
export type RoadChainLookup = (from: Point | 'edge', anchor: Point, stops: Point[], to: Point | 'edge', options: Omit<RoadChainOptions, 'worldSize'>) => RoadChain | string | undefined

// The point on the nearest road of these kinds within so many metres (MapTools.nearRoad); undefined when none.
export type NearRoadLookup = (pos: Point, kinds: readonly string[], within: number) => { pos: Point; distance: number } | undefined
// Whether the nearest road of these kinds within so many metres of each point are joined (MapTools.roadsJoin).
export type RoadsJoinLookup = (a: Point, b: Point, kinds: readonly string[], within: number) => boolean

// RW_2's road type words (RW_fnc_rnParseTypes) as the Map Index's kinds.
const ROAD_KINDS: Record<string, string> = { trail: 'TRAIL', track: 'TRACK', road: 'ROAD', mainroad: 'MAIN ROAD', hidden: 'HIDE' }
// The Map Index's road kinds for RW_2's route type words (a Foot Patrol's routeTypes: trail, track, hidden).
export const roadKindsOf = (words: readonly string[]): string[] => kindsOf(words)
const kindsOf = (words: readonly string[]) => [...new Set(words.flatMap((w) => ROAD_KINDS[w.toLowerCase().replace(/\s/g, '')] ?? []))]
const snapOf = (settings: Record<string, unknown>) => (typeof settings.snapRadius === 'number' ? Math.max(10, settings.snapRadius) : catalog.roadChain.defaultSnapRadius)
const ONTO = 'onto the stretch of road its route runs on'

// For a system RW_2 drives on the roads from a start through points to an end (missionCatalog roadChain, a Convoy):
// the planner's start, points of interest and end, each moved where RW_2 would otherwise take a piece of road that
// joins nothing (roadChain in mapSearch.ts). The grid (where it is set off) stays. Returns the answers to use and a
// line per move; `fatal` when no stretch of road joins them all; undefined when the check cannot run or moves nothing.
export function onRoadChain(drafted: DraftedAnswers, grid: string, settings: Record<string, unknown>, chain: RoadChainLookup): { answers: DraftedAnswers; notes: string[] } | { fatal: string } | undefined {
  const anchor = gridToPoint(grid)
  if (!anchor) return undefined
  const place = (text: string | null | undefined, empty: Point | 'edge'): Point | 'edge' | undefined => {
    const t = (text ?? '').trim()
    if (t === '') return empty
    if (t.toLowerCase() === 'edge') return 'edge'
    return gridToPoint(t)
  }
  const from = place(drafted.startGrid, anchor)
  const to = place(drafted.endGrid, 'edge')
  const points = (drafted.waypoints ?? []).flatMap((w) => {
    const p = gridToPoint(w)
    return p ? [{ grid: normalizeGrid(w)!, p }] : []
  })
  // A start or end the mod cannot read is left to applyAnswers to report.
  if (!from || !to) return undefined
  const words = Array.isArray(settings.routeTypes) ? settings.routeTypes.filter((w): w is string => typeof w === 'string') : catalog.roadChain.defaultRouteTypes
  const kinds = kindsOf(words)
  const found = chain(from, anchor, points.map((x) => x.p), to, { kinds: kinds.length > 0 ? kinds : kindsOf(catalog.roadChain.defaultRouteTypes), snap: snapOf(settings), edgeEnd: 'farthest' })
  if (found === undefined) return undefined
  if (typeof found === 'string') return { fatal: `RW_2 would find no road route for it: ${found}` }
  const notes: string[] = []
  const was = (text: string | null | undefined, empty: string) => normalizeGrid(text ?? '') ?? empty
  const answers: DraftedAnswers = { ...drafted }
  if (found.pinnedStart) {
    notes.push(`it starts from the map edge road at ${found.pinnedStart.grid}, since the one RW_2 would take joins nothing on its way`)
    answers.startGrid = found.pinnedStart.grid
  } else if (found.start !== 'edge' && found.start.moved > 0) {
    notes.push(`its start moved ${found.start.moved} m from ${was(drafted.startGrid, grid)} to ${found.start.grid}, ${ONTO}`)
    answers.startGrid = found.start.grid
  }
  found.stops.forEach((stop, i) => {
    if (stop.moved > 0) notes.push(`its point ${i + 1} moved ${stop.moved} m from ${points[i]!.grid} to ${stop.grid}, ${ONTO}`)
  })
  if (found.stops.some((s) => s.moved > 0)) answers.waypoints = found.stops.map((s, i) => (s.moved > 0 ? s.grid : points[i]!.grid))
  if (found.pinnedEnd) {
    notes.push(`its end set to the map edge road at ${found.pinnedEnd.grid}, the farthest one the roads from its start reach`)
    answers.endGrid = found.pinnedEnd.grid
  } else if (found.end !== 'edge' && found.end.moved > 0) {
    notes.push(`its end moved ${found.end.moved} m from ${was(drafted.endGrid, '')} to ${found.end.grid}, ${ONTO}`)
    answers.endGrid = found.end.grid
  }
  return notes.length > 0 ? { answers, notes } : undefined
}

// For a system RW_2 builds on the road nearest its grid within its snapRadius, over its roadTypes (missionCatalog
// onRoad, a Wiretap): the grid moved onto the nearest such road when it is more than half the snap radius off, so
// RW_2 still finds it; `fatal` when there is none within maxMove.
export function onRoad(grid: string, settings: Record<string, unknown>, near: NearRoadLookup): { grid: string; moved: number } | { fatal: string } {
  const at = gridToPoint(grid)
  if (!at) return { grid, moved: 0 }
  const words = Array.isArray(settings.roadTypes) ? settings.roadTypes.filter((w): w is string => typeof w === 'string') : []
  const kinds = kindsOf(words.length > 0 ? words : catalog.roadChain.defaultRouteTypes)
  const snap = typeof settings.snapRadius === 'number' ? Math.max(10, settings.snapRadius) : 100
  const road = near(at, kinds, catalog.onRoad.maxMove)
  if (!road) return { fatal: `RW_2 would find no road or trail of its types (${words.join(', ') || 'the default'}) within ${snap} m of it, and none lies within ${catalog.onRoad.maxMove} m` }
  if (road.distance <= snap / 2) return { grid, moved: 0 }
  return { grid: gridOf([Math.round(road.pos[0]), Math.round(road.pos[1])]), moved: Math.max(1, Math.round(road.distance)) }
}

// How far apart two Static Defense guns are kept when the app moves their pits.
const GUN_APART = 30

const LEG_TYPES = ['boat', 'truck', 'carry']

// For a Logistics Route (missionCatalog roadChain stages): each truck leg checked the way RW_2 plans it (fn_lrPlan),
// over the road types its trucks use, and the whole line made to leave by another side of the map than it came in by
// when it starts and ends by truck (RW_2 cannot be followed on the water from here, so a boat end is not judged). A
// leg's start or end at a drop or stash, a handoff grid and each waypoint are moved onto the stretch of road the leg
// runs on; a map edge start or end RW_2 would take on other roads, or on the side it came in by, gets a waypoint on
// the edge road to use (RW_2 comes in by the edge road nearest the first waypoint, and leaves by the one nearest the
// last). A stop beside a boat leg is never moved off its water. Every leg is checked again once all are moved.
export function stagesOnRoads(stages: DraftedStage[], settings: Record<string, unknown>, chain: RoadChainLookup): { stages: DraftedStage[]; notes: string[] } | { fatal: string } | undefined {
  const out = stages.map((s) => ({ ...s, waypoints: s.waypoints ? [...s.waypoints] : s.waypoints }))
  const isLeg = (s: DraftedStage | undefined) => s !== undefined && LEG_TYPES.includes(String(s.type))
  if (!out.some((s) => s.type === 'truck')) return undefined
  const options = { kinds: kindsOf(catalog.roadChain.truckRouteTypes), snap: snapOf(settings), edgeEnd: 'nearestToLast' as const }
  const bothTruck = out[0]?.type === 'truck' && out.at(-1)?.type === 'truck' && out.length > 1
  type End = { at: Point | 'edge'; point?: number; handoff?: 'from' | 'to' }
  const endOf = (i: number, which: 'from' | 'to'): End | undefined => {
    const text = (out[i]![which] ?? '').trim()
    const n = which === 'from' ? i - 1 : i + 1
    const neighbour = out[n]
    // A leg beside a stash or drop starts or ends at that stop, whatever its own `from` or `to` says: RW_2 ignores
    // the text there (fn_lrStages), and buildStages in answers.ts leaves it out of the import.
    if (neighbour && !isLeg(neighbour)) {
      const p = gridToPoint(neighbour.grid ?? '')
      return p ? { at: p, point: n } : undefined
    }
    if (text.toLowerCase() === 'edge') return { at: 'edge' }
    // A handoff between two legs: this leg's own text, or the one the other leg gives.
    const shared = text || ((neighbour?.[which === 'from' ? 'to' : 'from'] ?? '').trim())
    const p = gridToPoint(shared)
    return p ? { at: p, handoff: which } : undefined
  }
  const run = (i: number, endNotOnSide?: number) => {
    const from = endOf(i, 'from')
    const to = endOf(i, 'to')
    if (!from || !to) return undefined
    const way = (out[i]!.waypoints ?? []).flatMap((w) => {
      const p = gridToPoint(w)
      return p ? [{ grid: normalizeGrid(w)!, p }] : []
    })
    const anchor = way[0]?.p ?? (to.at !== 'edge' ? to.at : from.at !== 'edge' ? from.at : undefined)
    if (!anchor) return undefined
    return { from, to, way, found: chain(from.at, anchor, way.map((w) => w.p), to.at, { ...options, ...(endNotOnSide !== undefined ? { endNotOnSide } : {}) }) }
  }
  const lastTruck = out.length - 1
  const notes: string[] = []
  let entrySide: number | undefined
  for (let i = 0; i < out.length; i++) {
    if (out[i]!.type !== 'truck') continue
    const ran = run(i, bothTruck && i === lastTruck ? entrySide : undefined)
    if (!ran) continue
    const { from, to, way, found } = ran
    if (found === undefined) return undefined
    const stage = `the truck leg at stage ${i + 1}`
    if (typeof found === 'string') return { fatal: `RW_2 would find no road route for ${stage}: ${found}` }
    if (i === 0) entrySide = found.startSide
    // A drop, stash or handoff moved onto the road; never one a boat leg also uses.
    const moveEnd = (end: End, stop: ChainStop | 'edge'): string | undefined => {
      if (stop === 'edge' || stop.moved === 0) return undefined
      if (end.point !== undefined) {
        const other = out[end.point + (end.point < i ? -1 : 1)]
        const was = normalizeGrid(out[end.point]!.grid ?? '')
        if (other?.type === 'boat') return `the ${out[end.point]!.type} at stage ${end.point + 1} is on no road the trucks of ${stage} can drive to, and moving it would take it off the boat's water`
        out[end.point] = { ...out[end.point]!, grid: stop.grid }
        notes.push(`the ${out[end.point]!.type} at stage ${end.point + 1} moved ${stop.moved} m from ${was} to ${stop.grid}, onto the stretch of road ${stage} runs on`)
      } else if (end.handoff) {
        const n = end.handoff === 'from' ? i - 1 : i + 1
        if (out[n]?.type === 'boat') return `the handoff of ${stage} is on no road its trucks can drive to, and moving it would take it off the boat's water`
        out[i] = { ...out[i]!, [end.handoff]: stop.grid }
        if (out[n]) out[n] = { ...out[n]!, [end.handoff === 'from' ? 'to' : 'from']: stop.grid }
        notes.push(`the handoff of ${stage} moved ${stop.moved} m to ${stop.grid}, onto the stretch of road it runs on`)
      }
      return undefined
    }
    const bad = moveEnd(from, found.start) ?? moveEnd(to, found.end)
    if (bad) return { fatal: bad }
    let waypoints = found.stops.map((s, k) => (s.moved > 0 ? s.grid : way[k]!.grid))
    found.stops.forEach((s, k) => {
      if (s.moved > 0) notes.push(`waypoint ${k + 1} of ${stage} moved ${s.moved} m from ${way[k]!.grid} to ${s.grid}, onto the stretch of road it runs on`)
    })
    if (found.pinnedStart) {
      waypoints = [found.pinnedStart.grid, ...waypoints]
      notes.push(`${stage} comes in by the map edge road at ${found.pinnedStart.grid}, since the one RW_2 would take joins nothing on its way`)
    }
    if (found.pinnedEnd) {
      waypoints = [...waypoints, found.pinnedEnd.grid]
      const why = bothTruck && i === lastTruck && entrySide !== undefined ? 'a supply line must leave by another side of the map than it came in by' : 'the one RW_2 would take joins nothing on its way'
      notes.push(`${stage} leaves by the map edge road at ${found.pinnedEnd.grid}, since ${why}`)
    }
    if (waypoints.length > 0 || (out[i]!.waypoints ?? []).length > 0) out[i] = { ...out[i]!, waypoints }
  }
  if (notes.length === 0) return undefined
  // Once all are moved, every truck leg must be one RW_2 drives as it stands.
  let side: number | undefined
  for (let i = 0; i < out.length; i++) {
    if (out[i]!.type !== 'truck') continue
    const again = run(i, bothTruck && i === lastTruck ? side : undefined)?.found
    if (i === 0 && again && typeof again === 'object') side = again.startSide
    const still = !again || typeof again === 'string' || again.pinnedStart || again.pinnedEnd || [again.start, ...again.stops, again.end].some((s) => s !== 'edge' && s.moved > 0)
    if (still) return { fatal: `its truck legs could not be put on roads that join up (the truck leg at stage ${i + 1})` }
  }
  return { stages: out, notes }
}

// The nearest waterway within so many metres (MapTools.nearWater): the nearest point on its line, how far that is,
// and the Map Index's narrowest and average width for the whole line.
export type NearWaterLookup = (pos: Point, within: number) => { pos: Point; distance: number; least: number; average: number } | undefined

// For a Logistics Route: each stash beside a boat leg within reach of water, as RW_2 wants it (fn_lrPlan: water within
// waterSnapRadius of the stash, or the whole route is skipped). The index gives one width for a whole waterway, so a
// stash counts as near enough only when it is even at the waterway's narrowest, with catalog.stashOnWater.margin to
// spare; one that is not is moved to the bank on the side it was drafted, `bank` metres past the waterway's average
// half width (never further out than the narrowest still allows). A neighbouring leg's waypoint at the old grid moves
// with it. `fatal` when a stash has no water within maxMove.
// Metres a porter walks from one point to another the way RW_2 plans a carry leg (fn_lrPlan): along trails, tracks
// and hidden paths when they join the two, else straight. Undefined when the map is not known.
export type FootPathLookup = (from: Point, to: Point) => number | undefined

// For a Logistics Route: every carry leg (porters on foot) measured from the stop or handoff before it, through its
// waypoints, to the one after it, and the line refused when one is longer than missionCatalog carryLegs.maxMetres.
// Mules walk at muleSpeed, so a longer leg is not done within a night and its load never arrives.
export function carryLegsTooLong(stages: DraftedStage[], walk: FootPathLookup): string | undefined {
  const max = catalog.carryLegs.maxMetres
  const isLeg = (s: DraftedStage | undefined) => s !== undefined && LEG_TYPES.includes(String(s.type))
  const endOf = (i: number, which: 'from' | 'to'): Point | undefined => {
    const neighbour = stages[which === 'from' ? i - 1 : i + 1]
    if (neighbour && !isLeg(neighbour)) return gridToPoint(neighbour.grid ?? '')
    const text = (stages[i]![which] ?? '').trim() || ((neighbour?.[which === 'from' ? 'to' : 'from'] ?? '').trim())
    return gridToPoint(text)
  }
  for (let i = 0; i < stages.length; i++) {
    if (stages[i]!.type !== 'carry') continue
    const from = endOf(i, 'from')
    const to = endOf(i, 'to')
    if (!from || !to) continue
    const points = [from, ...(stages[i]!.waypoints ?? []).map((w) => gridToPoint(w)).filter((p): p is Point => p !== undefined), to]
    let metres = 0
    for (let k = 1; k < points.length; k++) metres += walk(points[k - 1]!, points[k]!) ?? Math.hypot(points[k]![0] - points[k - 1]![0], points[k]![1] - points[k - 1]![1])
    if (metres > max) return `its carry leg at stage ${i + 1} is ${(metres / 1000).toFixed(1)} km along the trails, longer than the ${max / 1000} km porters can carry a load in a night`
  }
  return undefined
}

export function stashesOnWater(stages: DraftedStage[], settings: Record<string, unknown>, near: NearWaterLookup): { stages: DraftedStage[]; notes: string[] } | { fatal: string } | undefined {
  const { margin, bank, maxMove } = catalog.stashOnWater
  const fallback = Number(systemFor('instruction', 'logisticsRoute')?.settings.find((s) => s.key === 'waterSnapRadius')?.default ?? 50)
  const reach = typeof settings.waterSnapRadius === 'number' && settings.waterSnapRadius >= 0 ? settings.waterSnapRadius : fallback
  const out = stages.map((s) => ({ ...s, waypoints: s.waypoints ? [...s.waypoints] : s.waypoints }))
  const notes: string[] = []
  for (let i = 0; i < out.length; i++) {
    const stash = out[i]!
    if (stash.type !== 'stash' || (out[i - 1]?.type !== 'boat' && out[i + 1]?.type !== 'boat')) continue
    const was = normalizeGrid(stash.grid ?? '')
    const at = was ? gridToPoint(was) : undefined
    if (!was || !at) continue
    const water = near(at, maxMove)
    if (!water) return { fatal: `the stash at stage ${i + 1} is beside a boat leg, RW_2 needs water within ${reach} m of it, and the map shows none within ${maxMove} m of ${was}` }
    if (water.distance - water.least / 2 <= reach - margin) continue
    const fromLine = Math.min(water.average / 2 + bank, water.least / 2 + reach - margin)
    const [dx, dy] = [at[0] - water.pos[0], at[1] - water.pos[1]]
    const scale = fromLine / Math.hypot(dx, dy)
    const grid = gridOf([Math.round(water.pos[0] + dx * scale), Math.round(water.pos[1] + dy * scale)])
    out[i] = { ...stash, grid }
    for (const n of [i - 1, i + 1]) {
      const leg = out[n]
      if (leg && LEG_TYPES.includes(String(leg.type)) && leg.type !== 'boat' && leg.waypoints?.some((w) => normalizeGrid(w) === was)) {
        out[n] = { ...leg, waypoints: leg.waypoints.map((w) => (normalizeGrid(w) === was ? grid : w)) }
      }
    }
    const moved = Math.round(Math.hypot(at[0] - gridToPoint(grid)![0], at[1] - gridToPoint(grid)![1]))
    notes.push(`the stash at stage ${i + 1} moved ${moved} m from ${was} to ${grid}, to the bank of the water its boat comes by, since RW_2 needs water within ${reach} m of it`)
  }
  return notes.length > 0 ? { stages: out, notes } : undefined
}

// The kinds of road RW_2's porters walk (fn_lrPlan _trailTypes).
const CARRY_TRAILS = ['TRAIL', 'TRACK', 'HIDE'] as const

// For a Logistics Route: every stop beside a carry leg within reach of a trail, as RW_2 wants it (fn_lrPlan snaps each
// of a carry leg's points to the nearest trail, track or hidden path within snapRadius, and the porters walk straight
// where there is none). A stop beside a truck leg is left alone (it belongs on the road). One that is not near enough
// is moved to the nearest point, ring by ring, that is (catalog.stashByTrail), a stash beside a boat leg only where its
// water is still near enough as stashesOnWater wants it; the carry leg's waypoint at the old grid moves with it. A stop
// with no such point within maxMove is left where it is and listed: the porters walk straight from it, which RW_2 only
// warns of.
export function stopsByTrails(stages: DraftedStage[], settings: Record<string, unknown>, nearRoad: NearRoadLookup, nearWater?: NearWaterLookup, joins?: RoadsJoinLookup): { stages: DraftedStage[]; notes: string[] } | undefined {
  const { margin, movedMargin, step, maxMove } = catalog.stashByTrail
  const setting = (key: string, fallback: number) => {
    const set = settings[key]
    if (typeof set === 'number' && set >= 0) return set
    return Number(systemFor('instruction', 'logisticsRoute')?.settings.find((s) => s.key === key)?.default ?? fallback)
  }
  const snap = setting('snapRadius', 200)
  const reach = setting('waterSnapRadius', 50)
  const water = catalog.stashOnWater.margin
  const out = stages.map((s) => ({ ...s, waypoints: s.waypoints ? [...s.waypoints] : s.waypoints }))
  const notes: string[] = []
  const onTrail = (p: Point, spare = margin) => nearRoad(p, CARRY_TRAILS, snap - spare) !== undefined
  for (let i = 0; i < out.length; i++) {
    const stop = out[i]!
    const [before, after] = [out[i - 1]?.type, out[i + 1]?.type]
    if (LEG_TYPES.includes(String(stop.type)) || (before !== 'carry' && after !== 'carry') || before === 'truck' || after === 'truck') continue
    const was = normalizeGrid(stop.grid ?? '')
    const at = was ? gridToPoint(was) : undefined
    if (!was || !at) continue
    // The next point of each carry leg beside it, the way the porters go from it or come to it.
    const nextOf = (n: number, last: boolean): Point | undefined => {
      const leg = out[n]
      if (leg?.type !== 'carry') return undefined
      const points = (leg.waypoints ?? []).filter((w) => normalizeGrid(w) !== was)
      const grid = (last ? points.at(-1) : points[0]) ?? out[last ? n - 1 : n + 1]?.grid ?? ''
      return gridToPoint(grid)
    }
    const nexts = [nextOf(i - 1, true), nextOf(i + 1, false)].filter((p): p is Point => p !== undefined)
    const joined = (p: Point, spare = margin) => !joins || nexts.every((q) => joins(p, q, CARRY_TRAILS, snap - spare))
    if (onTrail(at) && joined(at)) continue
    const byBoat = before === 'boat' || after === 'boat'
    const wet = (p: Point) => {
      if (!byBoat) return true
      if (!nearWater) return false
      const w = nearWater(p, reach)
      return w !== undefined && w.distance - w.least / 2 <= reach - water
    }
    // The grid written, not the ring point, is what RW_2 reads. The first ring point that passes only just passes, so a
    // moved stop is first given movedMargin to spare, and only margin when nothing within maxMove has that.
    const search = (spare: number): Point | undefined => {
      for (let r = step; r <= maxMove; r += step) {
        const count = Math.max(8, Math.ceil((2 * Math.PI * r) / step))
        for (let k = 0; k < count; k++) {
          const p = gridToPoint(gridOf([Math.round(at[0] + r * Math.cos((2 * Math.PI * k) / count)), Math.round(at[1] + r * Math.sin((2 * Math.PI * k) / count))]))!
          if (onTrail(p, spare) && wet(p) && joined(p, spare)) return p
        }
      }
      return undefined
    }
    const roomy = search(Math.max(margin, movedMargin ?? margin))
    const found = roomy ?? search(margin)
    const what = byBoat ? 'with its water still near enough' : 'there'
    if (!found) {
      notes.push(`the ${stop.type} at stage ${i + 1} (${was}) has no trail within ${snap} m that joins its porters' way, and none ${what} within ${maxMove} m, so its porters walk straight to the trail`)
      continue
    }
    const grid = gridOf([Math.round(found[0]), Math.round(found[1])])
    out[i] = { ...stop, grid }
    for (const n of [i - 1, i + 1]) {
      const leg = out[n]
      if (leg?.type === 'carry' && leg.waypoints?.some((w) => normalizeGrid(w) === was)) out[n] = { ...leg, waypoints: leg.waypoints.map((w) => (normalizeGrid(w) === was ? grid : w)) }
    }
    const moved = Math.round(Math.hypot(at[0] - found[0], at[1] - found[1]))
    const edge = roomy ? '' : `, though only just (no point ${what} within ${maxMove} m has ${movedMargin} m to spare, so RW_2 may still have its porters walk straight from it)`
    notes.push(`the ${stop.type} at stage ${i + 1} moved ${moved} m from ${was} to ${grid}, within ${snap} m of a trail that joins its porters' way${byBoat ? ' and still by its water' : ''}${edge}, since RW_2's porters walk straight from a stop with none that near`)
  }
  return notes.length > 0 ? { stages: out, notes } : undefined
}

// The radius of the mod's own site for an objective with no composition from the library, or undefined for one
// that is left where it is: not an objective, or one that belongs on a road or waterway (missionCatalog onRoutes).
export function ownSiteRadius(type: string, overrides: Record<string, unknown>): number | undefined {
  if (!(isObjective(type) || catalog.notObjectives.includes(type)) || catalog.onRoutes.includes(type)) return undefined
  const set = Number(overrides.clearRadius ?? systemFor('instruction', type)?.settings.find((x) => x.key === 'clearRadius')?.default)
  return Number.isFinite(set) && set > 0 ? set : catalog.ownSiteRadius
}

const gridParam = (description: string) => ({ type: 'string', description: `${description} 8-digit grid, easting then northing, e.g. "04521873".` })
// The map tools are not strict: with them strict the planner's request was refused as too large a grammar once its
// answer gained startTime (12 December 2026). runMapTool takes any input and says what is wrong with it.
const tool = (name: string, description: string, properties: Record<string, unknown>): AiTool => ({
  name,
  description,
  schema: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties },
  strict: false
})

export const MAP_TOOLS: AiTool[] = [
  tool(
    'map_overview',
    'The whole mission map summarised one 1 km square at a time: metres of trail and road by type, waterways, buildings, named villages and counts of flat sites. Call this first to learn the lie of the land. Squares that hold nothing are left out.',
    {}
  ),
  tool('look_at', 'What is at and around one grid: the nearest village, road or trail and water with distance and bearing, flat ground within 500 m, and what the surrounding 1 km square holds.', {
    grid: gridParam('The point to look at.')
  }),
  tool('flat_ground', 'Flat sites near a grid, nearest first, each with its grid and the largest clear radius that fits. Use it to place camps, objectives and anything else that needs level ground.', {
    grid: gridParam('The centre of the search.'),
    withinMetres: { type: 'integer', description: 'How far to search, in metres. 500 to 2000 is usual.' },
    minRadius: { type: 'number', description: "The smallest clear radius wanted, in metres: half the width of what must stand there (a composition's radius). Each map measures flat ground at a few radii of its own; 0 gives every flat site." }
  }),
  tool('route', 'The shortest way between two grids on foot (trails and tracks), by vehicle (roads and tracks) or by boat (waterways), with its length and grids along it. Says so when the two are not connected.', {
    fromGrid: gridParam('The start.'),
    toGrid: gridParam('The end.'),
    mode: { type: 'string', enum: ['foot', 'vehicle', 'boat'] }
  })
]

// The same tools for a job that works across a campaign's joined maps (mapSets.ts, mapLayout.ts): each names the map
// it reads, "" for the map the job is about. runJoinedMapTool answers them.
const MAP_ARG = { type: 'string', description: 'Which map to read: the world name of one of the joined maps given, or "" for the map this job is about.' }
export const JOINED_MAP_TOOLS: AiTool[] = MAP_TOOLS.map((t) => tool(t.name, `${t.description} Give the map it is on.`, { ...((t.schema as { properties: Record<string, unknown> }).properties), map: MAP_ARG }))

// What the map tools need from the map library. The main process supplies it; tests supply a stand-in.
export interface MapLookups {
  squares(): SquareSummary[]
  probe(pos: Point): MapProbe | undefined
  flatSites(pos: Point, within: number, minRadius: number): FlatSite[]
  route(from: Point, to: Point, mode: 'foot' | 'vehicle' | 'boat'): Route | undefined
  places(): PlaceForAi[]
  // The Map Index fields near a point, for Civilian Activity. Optional: without it a village gets no fields.
  fields?(pos: Point, within: number): FieldRow[]
  // A spot this many metres off the nearest road or trail for a composition whose card says offRoad, with the
  // edge of its radius `gap` metres from every road and waterway and no building in its cleared ground.
  offRoad?(pos: Point, metres: number, radius: number, gap: number): OffRoadSpot | undefined
  // The nearest spot where any other composition's edge is `gap` metres from every road, trail and waterway, with
  // no building inside it. Optional: without these the composition stays at the planner's grid.
  // `ring`: of the spots that pass, the one with the most flat, dry ground in this ring round it that a crew on foot
  // can reach (missionCatalog dryRing: a Mobile Mortar's firing positions).
  clearSpot?(pos: Point, radius: number, gap: number, avoid?: Point[], awayBy?: number, flatOnly?: boolean, ring?: Ring): ClearSpot | undefined
}

const round = (n: number) => Math.round(n)

// The ring a system moves about round its site (missionCatalog dryRing), from its settings, the mod's defaults under
// them; undefined for any other system.
export function dryRingOf(type: string, settings: Record<string, SettingValue>): Ring | undefined {
  const rule = catalog.dryRing
  if (!rule.systems.includes(type)) return undefined
  const defaults = Object.fromEntries((systemFor('instruction', type)?.settings ?? []).map((x) => [x.key, x.default]))
  const value = (key: string) => {
    const v = settings[key] ?? defaults[key]
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined
  }
  const min = value(rule.minKey)
  const max = value(rule.maxKey)
  return min !== undefined && max !== undefined && max > 0 ? { min: Math.max(0, min), max: Math.max(min, max) } : undefined
}

// The Map Index's road and trail types in plain words for the AI. HIDE is a trail that is on the ground but not drawn
// on the map sheet; left as it is, the model took it for a place name ("the hide trail", "the Hide Line").
export const ROAD_WORDS: Record<string, string> = {
  TRAIL: 'trail',
  TRACK: 'track',
  ROAD: 'road',
  'MAIN ROAD': 'main road',
  HIDE: 'unmarked trail (on the ground, not drawn on the map)'
}
const roadWord = (kind: string) => ROAD_WORDS[kind] ?? kind.toLowerCase()
const inWords = (byKind: Record<string, number>) => Object.fromEntries(Object.entries(byKind).map(([k, v]) => [roadWord(k), v]))

// Runs one tool call and returns what the model reads back. A bad call returns a plain message, not an error, so
// the model can correct itself.
// Answers a joined map tool: `pick` gives the named map's lookups, or why it cannot be read.
export function runJoinedMapTool(pick: (map: string) => MapLookups | string, name: string, input: unknown): string {
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const maps = pick(typeof args.map === 'string' ? args.map.trim() : '')
  return typeof maps === 'string' ? maps : runMapTool(maps, name, input)
}

export function runMapTool(maps: MapLookups, name: string, input: unknown): string {
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const point = (key: string): Point | string => gridToPoint(String(args[key] ?? '')) ?? `"${String(args[key])}" is not an 8-digit grid.`
  switch (name) {
    case 'map_overview': {
      // One row per square, as bare values under a single header, so a large map stays cheap to read.
      const rows = maps.squares().map((s) => [
        s.square,
        round((s.roadMetres.TRAIL ?? 0) + (s.roadMetres.HIDE ?? 0)),
        round((s.roadMetres.TRACK ?? 0) + (s.roadMetres.ROAD ?? 0) + (s.roadMetres['MAIN ROAD'] ?? 0)),
        s.waterMetres,
        round(s.widestWater),
        s.buildings,
        [...new Set(s.villages.map((v) => v.name).filter((n) => n !== ''))].join(', '),
        Object.values(s.flatSites).reduce((a, b) => a + b, 0)
      ])
      return JSON.stringify({
        note: 'A square "0512" is the 1 km square east of grid line 05 and north of line 12; its south-west corner is grid 05001200. Squares that hold nothing are left out. trailMetres counts marked trails and unmarked ones (on the ground, not drawn on the map).',
        namedPlaces: maps.places(),
        columns: ['square', 'trailMetres', 'roadMetres', 'waterwayMetres', 'widestWaterMetres', 'buildings', 'namedVillages', 'flatSites'],
        rows
      })
    }
    case 'look_at': {
      const pos = point('grid')
      if (typeof pos === 'string') return pos
      const probe = maps.probe(pos)
      if (!probe) return 'That grid is off the map.'
      return JSON.stringify({
        ...probe,
        area: { ...probe.area, roadMetres: inWords(probe.area.roadMetres) },
        ...(probe.road ? { road: { ...probe.road, name: roadWord(probe.road.name) } } : {})
      })
    }
    case 'flat_ground': {
      const pos = point('grid')
      if (typeof pos === 'string') return pos
      const within = Math.min(Math.max(Number(args.withinMetres) || 1000, 100), 5000)
      const sites = maps.flatSites(pos, within, Math.max(Number(args.minRadius) || 0, 0))
      return sites.length === 0
        ? `No flat site with that radius within ${within} m.`
        : JSON.stringify(sites.map((s) => ({ grid: s.grid, clearRadiusMetres: s.radius, distanceMetres: round(s.distance), bearing: s.bearing })))
    }
    case 'route': {
      const from = point('fromGrid')
      const to = point('toGrid')
      if (typeof from === 'string') return from
      if (typeof to === 'string') return to
      const mode = args.mode === 'vehicle' || args.mode === 'boat' ? args.mode : 'foot'
      const found = maps.route(from, to, mode)
      if (!found) return `No ${mode} route: one end is more than 1 km from that network, or the two ends are not connected.`
      // A dozen grids along the way are enough to describe it.
      const step = Math.max(1, Math.floor(found.points.length / 12))
      const along = found.points.filter((_, i) => i % step === 0).map(([x, y]) => `${String(Math.floor(x / 10)).padStart(4, '0')}${String(Math.floor(y / 10)).padStart(4, '0')}`)
      // How far each end is from the network matters: RW_2 starts a convoy, truck or boat on the road or water nearest the
      // grid it is given, which may be a piece that joins nothing; the route found is on the network at joinsAt/leavesAt.
      const far = found.start.offset > 100 || found.end.offset > 100
      return JSON.stringify({ lengthMetres: found.distance, straightLineMetres: found.straightLine, joinsAt: found.start.grid, joinsMetresFromFromGrid: found.start.offset, leavesAt: found.end.grid, leavesMetresFromToGrid: found.end.offset, ...(far ? { note: 'An end is more than 100 m from where this route joins the network. A system that follows it must be given joinsAt and leavesAt (and grids along it), not fromGrid and toGrid: the mod starts it on the nearest road or water, which may not connect.' } : {}), metresByKind: mode === 'boat' ? found.byKind : inWords(found.byKind), gridsAlongIt: along })
    }
    default:
      return `There is no tool called ${name}.`
  }
}

// --- The request -------------------------------------------------------------------------------------------------

export interface DraftedInstruction extends DraftedAnswers {
  system: string
  name: string
  grid: string
  // mobileMortar only: what it shells.
  targetGrid: string | null
  // Whose troops, for a system that has troops; null otherwise.
  faction: string | null
  tier: string | null
  // The world entity this stands for, when it is one that already exists.
  entityId: number | null
  // The composition from the library that is its site, for a system that takes one; null leaves the mod's own.
  composition?: string | null
  // Which of that composition's targets the team is sent against; null takes the author's first choice.
  compositionTarget?: string | null
  // Static Defense only: one 8-digit grid per gun. Its own grid is not used.
  sites?: string[] | null
  // Why it is here, for the user reviewing the draft.
  reason: string
}

export interface DraftReply {
  title: string
  concept: string
  instructions: DraftedInstruction[]
  // Five days of weather from the day of the mission.
  forecast?: ForecastDay[]
  // The hour day 1 starts at in the game, "HH:MM" (Mission.startTime). Older answers have none.
  startTime?: string
}

// The compositions a campaign's mission may use: its factions' and profile's, and only those some system the model
// may draft can take. Never the hand-made destroyed ones: what is left of a destroyed site is its wreck site, built
// by the app (wreckSites.ts). They stay in the library for the Mission Builder.
const libraryFor = (assets: CampaignAssets, systems: string[], profileId?: ProfileId) =>
  compositionsIn(assets.map((f) => f.faction), profileId).filter((c) => c.state !== 'destroyed' && systems.some((s) => fitsSystem(c, s)))

function draftSchema(assets: CampaignAssets, systems: string[], profileId?: ProfileId): Record<string, unknown> {
  const answers = answerSchema(profileId, libraryFor(assets, systems, profileId).filter((c) => c.fits.includes('logisticsRoute')).map((c) => c.id))
  const tiers = [...new Set(assets.flatMap((f) => f.tiers.map((t) => t.id)))]
  const sites = libraryFor(assets, systems, profileId).map((c) => c.id)
  return {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'concept', 'forecast', 'startTime', 'instructions'],
    properties: {
      startTime: { type: 'string', description: 'The time of day the game starts on the first day, HH:MM on the 24-hour clock, to suit the mission: see startTime in your instructions. Ignored on a later day.' },
      forecast: {
        type: 'array',
        description: `The weather for ${FORECAST_DAYS} days starting with the day of the mission, one entry a day, in order.`,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['weather', 'note'],
          properties: {
            weather: { type: 'string', enum: Object.keys(WEATHER_LABELS), description: Object.entries(WEATHER_LABELS).map(([id, label]) => `${id}: ${label}`).join('; ') },
            note: { type: 'string', description: 'A few words a forecaster would add, e.g. "Ground fog in the valleys until mid-morning".' }
          }
        }
      },
      title: { type: 'string', description: 'A short mission title.' },
      concept: { type: 'string', description: 'Three to six sentences for the user: what the mission is, what the enemy has in the area and why you placed things where you did.' },
      instructions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['system', 'name', 'grid', 'targetGrid', 'sites', ...Object.keys(answers), 'faction', 'tier', 'entityId', 'composition', 'compositionTarget', 'reason'],
          properties: {
            system: { type: 'string', enum: systems },
            name: { type: 'string', description: 'A short name for the user, e.g. "Camp above the river bend".' },
            grid: { type: 'string', description: '8-digit grid where it goes. Every grid must come from a map tool result.' },
            targetGrid: { type: 'string', description: 'Only for a system that takes a target: the 8-digit grid it shells. Empty otherwise.' },
            sites: { type: 'array', items: { type: 'string' }, description: 'Only for a system that takes sites (Static Defense): one 8-digit grid per gun, every one from a map tool result. Its grid is then ignored; give the first gun’s grid there. The app chooses each gun. Empty for every other system.' },
            ...answers,
            faction: { type: 'string', enum: ['', ...assets.map((f) => f.faction)], description: 'Whose troops, for a system that has troops. Empty otherwise.' },
            tier: tiers.length > 0 ? { type: 'string', enum: ['', ...tiers], description: 'Which tier of that faction. Empty for none.' } : { type: 'string', description: 'Empty.' },
            entityId: { type: 'integer', description: 'An id from the world entities given, when this instruction is that entity appearing in the mission. For wreckage, the wreck’s id (or a destroyed entity’s), with Generic Composition or Photograph and no composition. 0 otherwise.' },
            composition: sites.length > 0 ? { type: 'string', enum: ['', ...sites], description: 'The id of the composition that is its site, from compositionLibrary: one that names this system in forSystems, or any for a Generic Composition. Empty for the game’s own site.' } : { type: 'string', description: 'Empty.' },
            compositionTarget: { type: 'string', description: 'Only when the composition lists targets and the system has a target: the classname, from that list, the team is sent against. Empty takes the first listed.' },
            reason: { type: 'string', description: 'One or two sentences: why this, and why here.' }
          }
        }
      }
    }
  }
}

export interface DraftInput {
  campaign: { name: string; cycle: number; gameTime: string; blufor: string; enemy: string }
  // The draft as it stands: its map and guidance are the task; its instructions, if any, are what to revise.
  mission: Mission
  assets: CampaignAssets
  state: WorldState
  worldSize?: number
  profileId?: ProfileId
  // The game master's rules from the campaign's author.
  rules?: string[]
  // The author's ideas for this role (ideas.json): inspiration, never rules.
  ideas?: string[]
  // The briefing officer's open leads or taskings, and the intel reports held, so the mission can follow from them.
  items?: MissionItem[]
  // The campaign chain (chain.ts): the leads and taskings whose objective has moved away from their place. The
  // planner places the place as it is now, without him.
  goneFrom?: number[]
  reports?: IntelReport[]
  // What earlier missions showed, for the rules that depend on it.
  history?: RuleHistory
  // The unit's last finished missions, so this one is not the same again (variety.ts).
  recent?: PastMission[]
  // The team the mission is for.
  team?: string
  // The game master's record of the campaign so far.
  story?: GmStory
  // The composition each world entity was last given in a mission (variety.ts), so a site keeps its look.
  sites?: Record<number, string>
  // A single mission: there is no campaign world, so the whole enemy picture is made for this mission alone.
  standAlone?: boolean
  // The campaign's maps, so a mission on one of a set of joined maps knows the others and what lies across its edges.
  campaignMaps?: string[]
  // The campaign's cast (cast.ts): who each character face has been, so a face stays one person.
  cast?: Map<string, CastEntry>
  // Draws the few new faces the planner is offered (castView); without it every free face is offered.
  random?: () => number
  // What the campaign plan's step behind a lead or tasking is about (campaignPlan.ts), by the item's id.
  planSteps?: Record<number, string>
  // The campaign plan's settings, by instruction type, so the planner places each system as it will be set
  // (Static Defense that appears on detection stands further from the objectives).
  campaignSettings?: Record<string, Record<string, SettingValue>>
  // A follow-on given to the team in the field for this day (briefing.ts), while no task has been placed for it: the
  // planner adds its one objective beside the enemy's reaction. `about` is its campaign plan step's words, if any.
  followOnToday?: { item: MissionItem; about?: string }
  // The players' fallen on the mission's map (remains.ts): what the team said and where they truly lie, for a recovery
  // and for an enemy that knows of them.
  fallen?: { said: FallenSaid[]; truth: RemainsTruth[] }
  // Asked again (AiService.draftMission): what the first plan did not hold that the mission is built to (leadTarget.ts).
  missedTargets?: string[]
}

// The planner's reports: the eight newest, and any report an open lead or tasking rests on, newest first.
function reportsForPlanner(reports: IntelReport[], items: MissionItem[]): IntelReport[] {
  const behind = new Set(items.flatMap((m) => m.basis ?? []))
  const newest = [...reports].sort((a, b) => b.id - a.id)
  const chosen = new Set([...newest.slice(0, 8), ...newest.filter((r) => behind.has(r.id))])
  return newest.filter((r) => chosen.has(r))
}

export function draftMissionRequest(input: DraftInput): AiRequest {
  const { mission, state, assets } = input
  const systems = draftableFor(input.profileId, input.history).filter((s) => fielded(assets, s.id))
  const library = libraryFor(assets, systems.map((s) => s.id), input.profileId)
  const onMap = (map: unknown) => typeof map === 'string' && map.toLowerCase() === mission.map.toLowerCase()
  // The time the mission is played at, for how old each wreckage is.
  const now = mission.time ?? input.campaign.gameTime
  // The people with character faces the planner may give a POW camp, a Bright Light, an HVT or an informant.
  const people = castView(input.cast ?? new Map(), systems.map((s) => s.id), input.random)
  // What each lead, tasking, call-out or follow-on is about, and what to build its target with (leadTarget.ts).
  const drafts = systems.map((s) => s.id)
  const aboutOf = (m: MissionItem) => (input.profileId ? targetForPlanner(input.profileId, m, drafts) : undefined)
  const aboutTargets = [...(input.items ?? []), ...(input.followOnToday ? [input.followOnToday.item] : [])].some((m) => aboutOf(m)) || (mission.missionType !== undefined && mission.callOut === undefined && input.profileId !== undefined && targetForPlanner(input.profileId, { missionType: mission.missionType, targetKind: mission.targetKind }, drafts) !== undefined)
  const view = {
    campaign: input.campaign,
    map: { worldName: mission.map, metresAcross: input.worldSize ?? 'unknown' },
    // The maps this one joins and what of the world lies just across its edges: for knowing the country around, never
    // to place anything on another map. The mission is played on this map only.
    ...(joinedMapsView(input.campaignMaps ?? []) ? { joinedMaps: joinedMapsView(input.campaignMaps!), acrossThisMapsEdges: acrossTheEdges(state, mission.map, 2000, input.worldSize) } : {}),
    rulesFromTheCampaignAuthor: input.rules ?? [],
    ...ideasView(input.ideas),
    ...storyView(input.story),
    ...(input.history ? { aReconTeamHasBeenDetectedInAnEarlierMission: input.history.playersDetected } : {}),
    ...(input.team ? { theMissionIsFor: input.team } : {}),
    ...((input.history?.otherTeams ?? []).length > 0 ? { otherTeamsAreWorkingAt: input.history!.otherTeams } : {}),
    ...(input.standAlone ? { aStandAloneMission: prompts.draftMission.standAlone } : {}),
    // Not on a later day of a mission: that day only adds the enemy's reaction to what is already there.
    ...(dayOf(mission) === 1 && (input.recent ?? []).length > 0 ? { recentMissions: input.recent } : {}),
    ...(mission.missionType ? { typeOfMissionAskedFor: input.profileId ? choiceLabel(getGuidance(input.profileId).missionTypes, mission.missionType) : mission.missionType } : {}),
    ...(mission.missionType && mission.callOut === undefined && input.profileId && targetForPlanner(input.profileId, { missionType: mission.missionType, targetKind: mission.targetKind }, drafts) ? { whatItIsAbout: targetForPlanner(input.profileId, { missionType: mission.missionType, targetKind: mission.targetKind }, drafts) } : {}),
    ...(aboutTargets ? { aboutTheTarget: prompts.draftMission.leadTarget } : {}),
    ...((input.missedTargets ?? []).length > 0 ? { yourFirstPlanMissed: { why: prompts.draftMission.missedTargets, missed: input.missedTargets } } : {}),
    whatTheUserWants:
      mission.guidance.trim() !== ''
        ? mission.guidance
        : mission.missionType
          ? 'Nothing further. Build a mission of the type asked for.'
          : (input.items ?? []).length > 0
          ? 'Nothing further. Work from the open tasking or lead.'
            : 'Nothing given, and no tasking or lead is open. The choice is yours: pick the area and the mission the campaign’s situation makes most sensible for this team, and say in the concept why.',
    ...((input.items ?? []).some((m) => input.planSteps?.[m.id]) ? { aboutTheCampaignPlan: prompts.draftMission.campaignPlan } : {}),
    openTaskingsOrLeads: (input.items ?? []).map((m) => ({
      type: m.missionType,
      target: m.target,
      grid: m.grid,
      summary: m.summary,
      status: m.callOut ? 'a call-out the team has answered: plan the mission to this alone' : m.kind === 'leads' && m.status === 'accepted' ? 'selected by the team: plan the mission to this lead' : m.status,
      ...((m.basis ?? []).length > 0 ? { restsOnReports: m.basis!.map((id) => `R${id}`) } : {}),
      ...(input.planSteps?.[m.id] ? { campaignPlanStep: input.planSteps[m.id] } : {}),
      ...(input.goneFrom?.includes(m.id) ? { theObjectiveIsNoLongerHere: prompts.draftMission.objectiveGone } : aboutOf(m) ? { whatItIsAbout: aboutOf(m) } : {})
    })),
    // The newest reports, and every report a lead or tasking rests on.
    intelReportsHeld: reportsForPlanner(input.reports ?? [], input.items ?? []).map((r) => ({ ref: `R${r.id}`, cycle: r.cycle, grade: `${r.reliability}-${r.credibility}`, grid: r.grid, subject: r.subject, body: r.body })),
    ...(dayOf(mission) > 1
      ? {
          continuingTheMission: {
            day: dayOf(mission),
            ...(input.followOnToday
              ? {
                  followOnToday: {
                    type: input.profileId ? choiceLabel(getGuidance(input.profileId).missionTypes, input.followOnToday.item.missionType) : input.followOnToday.item.missionType,
                    target: input.followOnToday.item.target,
                    grid: input.followOnToday.item.grid ?? '',
                    summary: input.followOnToday.item.summary,
                    ...(aboutOf(input.followOnToday.item) ? { whatItIsAbout: aboutOf(input.followOnToday.item) } : {}),
                    ...(input.followOnToday.about ? { campaignPlanStep: input.followOnToday.about } : {})
                  }
                }
              : {}),
            carriedOver: mission.instructions.filter((i) => !i.background).map((i) => ({ system: i.type, name: i.label, grid: i.grid, ...answersView(i), troops: [i.faction, i.tier].filter(Boolean).join(' '), standsForEntityId: i.entity, ...(i.people ? { people: i.people } : {}), ...(typeof i.overrides.status === 'string' ? { stateFromYesterday: i.overrides.status } : {}) })),
            forecast: mission.forecast ?? []
          }
        }
      : { draftSoFar: mission.instructions.filter((i) => !i.background).map((i) => ({ system: i.scenery ? GENERIC_COMPOSITION.id : i.type, name: i.label, grid: i.grid, ...answersView(i), troops: [i.faction, i.tier].filter(Boolean).join(' '), standsForEntityId: i.entity, ...(i.people ? { people: i.people } : {}), ...(i.composition ? { composition: i.composition } : {}) })) }),
    ...(people ? { people } : {}),
    ...remainsView(input.fallen),
    // The object lists themselves are never sent: the model chooses by card.
    ...(library.length > 0 ? { compositionLibrary: library.map((c) => cardView(c, systems.map((s) => s.id))) } : {}),
    enemy: assets.map((f) => {
      const source = assetsFor(f.faction)
      return {
        faction: f.faction,
        name: source?.label ?? f.faction,
        tiers: f.tiers.map((t) => ({ tier: t.id, use: source?.tiers.find((s) => s.id === t.id)?.use ?? '' })),
        doesNotUse: f.unusedSystems
      }
    }),
    systemsYouMayUse: systems.map((s) => ({ ...s, isAnObjective: isObjective(s.id), ...guidanceFor(s.id, input.profileId), ...(input.campaignSettings?.[s.id] && Object.keys(input.campaignSettings[s.id]!).length > 0 ? { setForThisCampaign: input.campaignSettings[s.id] } : {}) })),
    world: {
      areas: state.area.filter((a) => onMap(a.values.map)).map((a) => ({ id: a.id, name: a.values.name, southWest: a.values.sw, northEast: a.values.ne, description: a.values.description })),
      entities: state.entity
        .filter((e) => !isGoal(e) && (e.values.map === '' || onMap(e.values.map)))
        .map((e) => {
          const partly = e.values.kind === 'wreck' ? undefined : partlyDestroyedView(state, e.id)
          return {
            id: e.id,
            name: e.values.name,
            kind: e.values.kind,
            side: e.values.side,
            faction: e.values.faction,
            tier: e.values.tier,
            areaId: e.values.area,
            grid: e.values.grid,
            status: e.values.status,
            strength: e.values.strength,
            number: e.values.number,
            description: e.values.description,
            ...(input.sites?.[e.id] ? { siteLastGiven: input.sites[e.id] } : {}),
            ...(e.values.kind === 'wreck' ? { wreckage: wreckView(e, state, now) } : {}),
            ...(partly ? { partlyDestroyed: partly } : {})
          }
        }),
      enemyBeliefs: beliefsHeld(state, 'opfor').map((k) => ({ belief: k.values.belief, ...learnedOn(k) })),
      playerBeliefs: beliefsHeld(state, 'blufor').map((k) => ({ belief: k.values.belief, ...learnedOn(k) }))
    }
  }
  return {
    job: 'draftMission',
    system: prompts.draftMission.system.join('\n'),
    user: `Draft the mission for cycle ${mission.cycle}.\n\n${JSON.stringify(view, null, 1)}`,
    schema: draftSchema(assets, systems.map((s) => s.id), input.profileId),
    tools: MAP_TOOLS
  }
}

// --- The answer --------------------------------------------------------------------------------------------------

export function readDraft(text: string): DraftReply | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  const v = parsed as Partial<DraftReply>
  if (typeof v?.title !== 'string' || typeof v.concept !== 'string' || !Array.isArray(v.instructions)) return undefined
  const ok = v.instructions.every((i) => typeof i === 'object' && i !== null && typeof i.system === 'string' && typeof i.grid === 'string' && typeof i.reason === 'string')
  return ok ? (v as DraftReply) : undefined
}

// Turns the model's answer into a draft mission. Each instruction is built the same way a person's is, so it is
// filled from the campaign's enemy assets; the model supplies only what, where and whose. Anything it names that
// the app does not know is left out and listed, never guessed at.
export interface DraftOptions {
  // The campaign objective's man, when the mission is built to finishing him (AiService): an HVT the planner gave no
  // character of its own is him, when the plan holds only one such HVT.
  objectiveMan?: Character
  // Picks each Static Defense gun and each Kit Carson informant; tests pass their own.
  random?: () => number
  // The map's fields near a point, for Civilian Activity.
  fields?: MapLookups['fields']
  // Sets a truck composition back from the road (card `offRoad`).
  offRoad?: MapLookups['offRoad']
  // Keeps every other composition off roads, trails and water.
  clearSpot?: MapLookups['clearSpot']
  // The water path between two points (MapTools route in boat mode), for systems RW_2 steers straight (steersStraight).
  waterPath?: (from: Point, to: Point) => Point[] | undefined
  // Metres along trails between two points (MapTools.route on foot), for a Logistics Route's carry legs.
  footPath?: FootPathLookup
  // Checks a convoy's start, points and end against the road network (MapTools.roadChain; missionCatalog roadChain).
  roadChain?: RoadChainLookup
  // The nearest road of these kinds within so many metres (MapTools.nearRoad; missionCatalog onRoad).
  nearRoad?: NearRoadLookup
  // Whether two points' nearest trails are joined (MapTools.roadsJoin), for a Logistics Route's carry legs.
  roadsJoin?: RoadsJoinLookup
  // The nearest waterway within so many metres (MapTools.nearWater), for a Logistics Route's stashes beside a boat leg.
  nearWater?: NearWaterLookup
  // The nearest waterway of a width between two values within so many metres (MapTools.nearChannel; missionCatalog onChannel).
  nearChannel?: (pos: Point, minWidth: number, maxWidth: number, within: number) => { pos: Point; distance: number } | undefined
  // Where a system that needs homes within a radius of its grid should stand (MapTools.nearHomes; missionCatalog onHomes).
  nearHomes?: (pos: Point, radius: number, within: number) => { pos: Point; distance: number } | undefined
  // The game time the mission is played at, for how old each wreckage is; the mission's own clock when not given.
  now?: string
  // Lays wrecks beside the map's roads (MapTools.roadside); without it each stays where it was lost.
  roadside?: RoadsidePlacer
  // The composition each world entity was last given (variety.ts), for the wreckage of a destroyed entity that has
  // no wreck site of its own.
  sites?: Record<number, string>
  // Every system the app can build, whatever the author's rules allow: for the performance test only (perfMission.ts).
  everySystem?: boolean
  // The campaign plan's settings (campaignPlan.ts), laid over the author's for each system, by instruction type.
  campaignSettings?: Record<string, Record<string, SettingValue>>
  // The map's size in metres, so a site moved out of a base stays on it.
  worldSize?: number
  // The campaign's cast (cast.ts), so each character face stays one person.
  cast?: Map<string, CastEntry>
  // Where a boat reaches the map's border by water from a point (MapTools.edgeWater): a Boat Route comes in from the
  // edge and goes out by it (edgeEnds), and so do civilian boats (edgeLane).
  edgeWater?: EdgeWaterLookup
  // Whether a point is on the water (MapTools.isWater), so a boat's way over a wide river is not taken for a break.
  isWater?: (p: Point) => boolean
  // A Photograph the planner named no fitting site for stands on one the app picks (photographSite).
  photographSites?: boolean
  // The map's villages (the Map Index's): on a mission's first day the app places Civilian Activity in each with
  // enough homes (missionCatalog.json backgroundVillages), where the planner placed none and the campaign may use it.
  villages?: { pos: Point; name: string; homes: number }[]
}

// The planner's start time, kept when it reads as a time of day; otherwise the one the mission had, if any.
function startOf(answer: unknown, current: Mission): { startTime?: string } {
  const text = readClockTime(answer)
  if (text) return { startTime: text }
  return current.startTime ? { startTime: current.startTime } : {}
}

// An instruction draftToMission left out of the plan: its system, the planner's name for it, and why.
export type LeftOut = { system: string; name: string; reason: string }

// What the planner is told when it is asked again for the targets its plan missed (yourFirstPlanMissed): each target
// missed, and after it whatever the app left out of the plan that would have built it, with the reason, so the second
// plan can place one that holds (a road watch's only traffic, a Logistics Route, left out for a carry leg too long).
export function missedTargetsFor(missing: WantedTarget[], leftOut: LeftOut[]): string[] {
  return missing.flatMap((w) => [
    missingText(w),
    ...leftOut.filter((l) => w.target.systems.includes(l.system)).map((l) => prompts.draftMission.leftOutTarget.replace('{name}', l.name).replace('{reason}', l.reason))
  ])
}

export function draftToMission(reply: DraftReply, current: Mission, assets: CampaignAssets, state: WorldState, profileId?: ProfileId, history?: RuleHistory, options: DraftOptions = {}): { mission: Mission; dropped: string[]; leftOut: LeftOut[] } {
  const random = options.random ?? Math.random
  const now = options.now ?? current.time ?? ''
  // The settings an instruction of a system takes before the app's own: the author's, then the campaign plan's.
  const author = (type: string): Record<string, SettingValue> => ({ ...authorSettings(type, profileId), ...(options.campaignSettings?.[type] ?? {}) })
  // Kit Carson's lines are written once every instruction is in, so his tips can find theirs.
  const informants = new Map<string, DraftedInformant>()
  const allowed = options.everySystem ? draftableFor() : draftableFor(profileId, history)
  // The next day of a mission keeps what it holds, its title and its forecast; the answer only adds to it. A new
  // mission is built from the answer alone, in its first day's weather.
  const continuing = dayOf(current) > 1
  const forecast = cleanForecast(reply.forecast)
  const mission: Mission = continuing
    ? { ...current, concept: reply.concept.trim(), instructions: [...current.instructions] }
    : withWeather({ ...current, title: reply.title.trim().slice(0, 120), concept: reply.concept.trim(), instructions: [], ...(forecast ? { forecast } : {}), ...startOf(reply.startTime, current) })
  const dropped: string[] = []
  // What was left out of the plan, and why, for the planner to hear when it is asked again (AiService).
  const leftOut: LeftOut[] = []
  const leaveOut = (system: string, name: string, reason: string) => {
    leftOut.push({ system, name, reason })
    dropped.push(`${name}: left out, because ${reason}.`)
  }
  // The character faces already in the mission (a later day carries its people), so none is given twice.
  const taken = new Set(mission.instructions.flatMap((i) => (i.people ?? []).map((p) => p.face)))
  // A draft being revised: the men it already holds may be given again, keeping their roles.
  const cast = continuing ? options.cast : withDraft(options.cast ?? new Map(), current.instructions, current.cycle)
  // The players' bases on this map: nothing of the enemy is placed within the rule's distance (homeBases.ts).
  const bases = history?.bases ?? []
  // Static Defense instructions built from this answer: a later one takes the author's supplement settings.
  let gunGroups = 0
  // The people of the map: Civilian Activity in every village with enough homes, on the first day only (a later day
  // carries them), where the campaign may use it and the planner placed none near.
  const villageRule = catalog.backgroundVillages
  const background = new Set<DraftedInstruction>()
  if (!continuing && options.villages && allowed.some((s) => s.id === CIVILIANS) && fielded(assets, CIVILIANS)) {
    const own = reply.instructions.filter((i) => i.system === CIVILIANS).flatMap((i) => (gridToPoint(i.grid) ? [gridToPoint(i.grid)!] : []))
    for (const v of options.villages) {
      if (v.homes < villageRule.minHomes || own.some((p) => Math.hypot(p[0] - v.pos[0], p[1] - v.pos[1]) < villageRule.apartMetres)) continue
      background.add({ system: CIVILIANS, name: v.name ? `${v.name} villagers` : `Villagers at ${gridOf(v.pos)}`, grid: gridOf(v.pos), targetGrid: null, faction: assets[0]?.faction ?? null, tier: null, entityId: null, reason: villageRule.reason })
    }
  }
  // The world character each man with a face stands for (cast.ts): the entity the planner named, when it is a
  // character, or the objective's man for the one HVT that names none.
  const characterOf = (d: DraftedInstruction): Character | undefined => {
    const e = find(state, 'entity', d.entityId)
    return e && e.values.kind === 'character' && (d.system !== HVT || e.values.side === 'opfor') ? { id: e.id, name: String(e.values.name ?? '') } : undefined
  }
  const unnamedHvts = reply.instructions.filter((d) => d.system === HVT && !characterOf(d))
  const objectiveMan = options.objectiveMan && unnamedHvts.length === 1 && !reply.instructions.some((d) => characterOf(d)?.id === options.objectiveMan!.id) ? unnamedHvts[0] : undefined
  for (const drafted of [...reply.instructions, ...background]) {
    const name = drafted.name?.trim() || drafted.system
    if (!allowed.some((s) => s.id === drafted.system)) {
      dropped.push(`${name}: the AI may not draft '${drafted.system}'.`)
      continue
    }
    // A Generic Composition is sent to the game as another system, with its own settings and no troops.
    const scenery = drafted.system === GENERIC_COMPOSITION.id
    const type = scenery ? GENERIC_COMPOSITION.builtAs : drafted.system
    const named = assets.find((f) => f.faction === drafted.faction)
    // A faction that has switched this system off: another of the campaign's enemies that fields it, or none at all.
    const switchedOff = named?.unusedSystems.includes(type) ?? false
    const instead = switchedOff ? assets.find((f) => !f.unusedSystems.includes(type)) : undefined
    if (switchedOff && !instead) {
      dropped.push(`${name}: ${assetsFor(named!.faction)?.label ?? named!.faction} do not use ${systemFor('instruction', type)?.label ?? type} in this campaign.`)
      continue
    }
    const faction = instead ? instead.faction : named ? named.faction : ''
    const mine = assets.find((f) => f.faction === faction)
    const tier = !instead && mine?.tiers.some((t) => t.id === drafted.tier) ? drafted.tier! : ''
    const made = newInstruction(type, mission, assets, faction, tier)
    if (!made) continue
    const system = systemFor('instruction', type)!
    const target = drafted.targetGrid ? normalizeGrid(drafted.targetGrid) : undefined
    // Wreckage: a wreck site, or a destroyed entity, named with no composition (or with the one it had standing). The
    // app lays out what is left itself; the planner says only that it is in the mission, and whether the team is
    // sent to photograph it.
    const standsFor = find(state, 'entity', drafted.entityId)
    const lastSite = standsFor ? options.sites?.[standsFor.id] : undefined
    // The hand-made destroyed compositions are not offered: wreckage is built from what stood there.
    const handMadeWreck = compositionById(drafted.composition)?.state === 'destroyed'
    const wreckage = !drafted.composition || handMadeWreck || drafted.composition === lastSite ? wreckageFor(standsFor, state, now, options.sites, drafted.grid) : undefined
    if (wreckage || standsFor?.values.kind === 'wreck') {
      if (!wreckage || (!scenery && type !== PHOTOGRAPH)) {
        dropped.push(`${name}: wreckage is shown only as a Generic Composition or photographed for a battle damage assessment.`)
        continue
      }
      if (partOfStandingSite(wreckage, state)) {
        dropped.push(`${name}: these wrecks are part of a site that still stands, and are shown with it.`)
        continue
      }
      const laid = wreckScenery([wreckage], mission, now, options.roadside)
      if (laid.length === 0) {
        dropped.push(`${name}: there is nothing of it to show.`)
        continue
      }
      const note = drafted.reason.trim()
      const [first, ...more] = scenery ? [undefined, ...laid] : laid
      if (first) {
        // The battle damage assessment: the photograph's site is the wreckage, its target the main wreck.
        const objects = JSON.parse(first.extra.composition!) as CompositionObject[]
        const main = mainWreck(objects)
        const cls = objects[main]?.[0]
        const several = cls !== undefined && objects.filter((o) => o[0] === cls).length > 1
        const marked = objects.map((o, i): CompositionObject => (several && i === main ? [o[0], o[1], o[2], true] : o))
        mission.instructions.push({
          ...made,
          label: name.slice(0, 120),
          grid: first.grid,
          entity: wreckage.id,
          extra: { ...made.extra, composition: JSON.stringify(marked) },
          overrides: { ...made.overrides, ...author(type), clearRadius: first.overrides.clearRadius!, ...(cls ? { targetClass: cls } : {}) },
          note
        })
      }
      more.forEach((piece, i) => mission.instructions.push({ ...piece!, label: (more.length > 1 ? `${name} (${i + 1})` : name).slice(0, 120), note }))
      continue
    }
    // Static Defense: one site per gun, each gun chosen by the app. No composition: the mod's own gun pit is used.
    if (type === STATIC_DEFENSE) {
      const wanted = Array.isArray(drafted.sites) && drafted.sites.length > 0 ? drafted.sites : [drafted.grid]
      const asked = wanted.filter((g) => !insideBase(g, bases))
      if (asked.length < wanted.length) dropped.push(`${name}: ${wanted.length - asked.length} gun site(s) inside the ground kept clear around a base were left out.`)
      // Each gun pit on dry ground clear of roads, water and buildings (RW_2 skips a site on water).
      // Each kept GUN_APART metres from the guns placed before it, so two never share one spot.
      // Only the Map Index's flat sites, which RW_2 measured on dry ground: a plain grid square may be a pond the
      // water list misses (overnight 2026-11-26), so a gun with no flat site in reach is left out.
      const taken: Point[] = []
      const dry = asked.flatMap((g) => {
        const at = options.clearSpot ? gridToPoint(g) : undefined
        if (!at) return [g]
        const spot = options.clearSpot!(at, catalog.ownSiteRadius, SITE_GAP, taken, GUN_APART, true)
        if (!spot) {
          dropped.push(`${name}: the gun site at ${g} was left out, because no flat dry ground clear of roads, trails, water and the other guns lies within 300 m.`)
          return []
        }
        if (spot.moved > 0) dropped.push(`${name}: a gun site moved ${spot.moved} m from ${g} to ${spot.grid}, onto flat dry ground clear of roads, trails and water.`)
        taken.push(spot.pos)
        return [spot.grid]
      })
      const { sites, kept } = gunSites(dry, aaGunsOf(assets, made.faction, made.tier), profileId, random)
      if (kept.length === 0) {
        dropped.push(`${name}: no gun was given a grid.`)
        continue
      }
      if (kept.length < dry.length) dropped.push(`${name}: ${dry.length - kept.length} gun site(s) had no proper grid and were left out.`)
      if (drafted.composition) dropped.push(`${name}: Static Defense takes no composition from the library, so the mod’s own is used.`)
      mission.instructions.push({
        ...made,
        label: name.slice(0, 120),
        grid: '',
        entity: find(state, 'entity', drafted.entityId) ? drafted.entityId : null,
        overrides: { ...made.overrides, ...author(type), ...(gunGroups++ > 0 ? (supplementSettings(type, profileId) ?? {}) : {}) },
        extra: { ...made.extra, sites },
        note: drafted.reason.trim()
      })
      continue
    }
    // The site, from the library. One the app does not know, or that does not fit this system or this enemy, is
    // left out and said so; the instruction stays, with the mod's own site.
    const namedSite = handMadeWreck ? undefined : compositionById(drafted.composition)
    const namedFits = namedSite !== undefined && fitsSystem(namedSite, drafted.system) && usableBy(namedSite, assets.map((f) => f.faction), profileId)
    // A Photograph never goes out on the mod's own site (a lone bulldozer): the app gives it one from the library.
    const forPhoto = options.photographSites && type === PHOTOGRAPH && !namedFits && !handMadeWreck
    const picked = forPhoto ? photographSite(assets, profileId, lastSite, random) : undefined
    if (forPhoto && !picked) {
      leaveOut(type, name, `a Photograph needs a site from the library and none may be used in this campaign`)
      continue
    }
    if (picked) dropped.push(`${name}: ${drafted.composition ? `the composition '${drafted.composition}' ${namedSite ? 'does not fit a Photograph in this campaign' : 'is not in the library'}` : 'no site was named'}, so it stands on '${picked.name}' (${picked.id}).`)
    const site = picked ?? namedSite
    const fits = site !== undefined && (picked !== undefined || namedFits)
    if (handMadeWreck) {
      dropped.push(`${name}: '${drafted.composition}' is a hand-made wreck, which the planner is no longer given: wreckage is built by the app from what stood there.`)
      if (scenery) continue
    }
    // Without a composition a Generic Composition is nothing at all.
    if (scenery && !fits && !handMadeWreck) {
      dropped.push(`${name}: a Generic Composition needs a composition from the library${drafted.composition ? `, and '${drafted.composition}' ${site ? 'may not be used in this campaign' : 'is not in it'}` : ''}.`)
      continue
    }
    if (drafted.composition && !fits && !handMadeWreck && !picked) dropped.push(`${name}: the composition '${drafted.composition}' ${site ? `does not fit ${system.label} in this campaign` : 'is not in the library'}, so the mod’s own site is used.`)
    // Part of the site destroyed in an earlier mission: those objects are left out and their wrecks lie where they stood.
    const standing = fits ? withPartialWrecks(site, partialWrecksOf(state, standsFor?.id, site.id), now) : undefined
    const placed = standing ? compositionFields(standing, type, drafted.compositionTarget) : undefined
    let grid = normalizeGrid(drafted.grid) ?? drafted.grid
    // A site inside a base is moved straight out to beyond its edge, before it is kept off roads and water.
    // It keeps the distance plus how far it reaches: its cleared ground, or the patrols it puts round it.
    const reach = Math.max(placed ? site!.radius : 0, spreadOf({ type, overrides: { ...made.overrides, ...author(type), ...(placed?.overrides ?? {}) } }))
    if (bases.length > 0 && keptFromBases({ type, scenery }) && !catalog.onRoutes.includes(type)) {
      const out = outOfBases(grid, bases, reach, options.worldSize)
      if (out === undefined) {
        leaveOut(type, name, `${grid} is too near a base of the players and no spot clear of it is on the map`)
        continue
      }
      if (out !== grid) dropped.push(`${name}: moved from ${grid} to ${out}, so it and its men keep clear of the players' base${bases.length > 1 ? 's' : ''}.`)
      grid = out
    }
    // No composition stands on a road, a trail or a waterway; trucks are hidden under the trees beside a road. The
    // app, not the planner, works out where: the planner gives the place, the app the exact spot.
    // The mod's own site of an objective is kept off roads and water too, by the ground it clears.
    const ownRadius = placed ? undefined : ownSiteRadius(type, { ...made.overrides, ...author(type) })
    // Systems the mod skips on water that have no site of their own go onto dry ground too (missionCatalog dryGrid).
    const at = placed || ownRadius !== undefined || catalog.dryGrid.includes(type) ? gridToPoint(grid) : undefined
    const radius = placed ? site!.radius : ownRadius ?? 0
    const truckSpot = at && placed && site!.offRoad && options.offRoad ? options.offRoad(at, site!.offRoad, site!.radius, SITE_GAP) : undefined
    if (truckSpot) {
      if (truckSpot.moved > 100) dropped.push(`${name}: moved ${truckSpot.moved} m from ${grid} to ${truckSpot.grid}, ${site!.offRoad} m off the nearest road or trail.`)
      grid = truckSpot.grid
    } else if (at && options.clearSpot) {
      // Trucks with no spot that far off the road are still never left on it.
      const trucks = placed && site!.offRoad && options.offRoad ? ` (no spot ${site!.offRoad} m off a road or trail)` : ''
      const found = options.clearSpot(at, radius, SITE_GAP, undefined, undefined, undefined, dryRingOf(type, { ...made.overrides, ...author(type) }))
      // Never back inside a base it was just moved out of: it stays where it is instead.
      const backInBase = found && bases.length > 0 && keptFromBases({ type, scenery }) && outOfBases(found.grid, bases, reach, options.worldSize) !== found.grid
      if (backInBase) dropped.push(`${name}: the nearest spot clear of roads, trails and water (${found.grid}) is inside a base of the players, so it stays at ${grid}.`)
      const spot = backInBase ? { pos: at, grid, moved: 0 } : found
      const off = 'roads, trails and water'
      if (spot && (spot.moved > 100 || trucks)) dropped.push(`${name}: moved ${spot.moved} m from ${grid} to ${spot.grid}, to stand clear of ${off}${trucks}.`)
      if (spot) grid = spot.grid
      else dropped.push(`${name}: no spot near ${grid} clear of ${off}${trucks}, so it stays where the planner put it.`)
    } else if (at && placed && site!.offRoad && options.offRoad) {
      dropped.push(`${name}: no spot near ${grid} ${site!.offRoad} m off a road or trail and clear of water and buildings, so it stays where the planner put it.`)
    }
    // A system RW_2 builds on the road nearest its grid (a Wiretap) goes onto one, or RW_2 skips it.
    if (options.nearRoad && catalog.onRoad.systems.includes(type)) {
      const road = onRoad(grid, { ...Object.fromEntries((systemFor('instruction', type)?.settings ?? []).map((x) => [x.key, x.default])), ...made.overrides, ...author(type) }, options.nearRoad)
      if ('fatal' in road) {
        leaveOut(type, name, `${road.fatal}`)
        continue
      }
      if (road.moved) {
        dropped.push(`${name}: moved ${road.moved} m from ${grid} to ${road.grid}, onto the nearest road or trail its poles can follow.`)
        grid = road.grid
      }
    }
    // A system RW_2 builds only on a channel of a certain width (a Waterway Ambush) goes onto one, or RW_2 skips it.
    if (options.nearChannel && catalog.onChannel.systems.includes(type)) {
      const at = gridToPoint(grid)
      const { minWidth, maxWidth, maxMove } = catalog.onChannel
      const water = at ? options.nearChannel(at, minWidth, maxWidth, maxMove) : undefined
      if (at && !water) {
        leaveOut(type, name, `RW_2 needs a channel ${minWidth} to ${maxWidth} m wide and none lies within ${maxMove} m of ${grid}`)
        continue
      }
      if (water && water.distance > 10) {
        const to = gridOf([Math.round(water.pos[0]), Math.round(water.pos[1])])
        dropped.push(`${name}: moved ${Math.round(water.distance)} m from ${grid} to ${to}, onto the nearest channel ${minWidth} to ${maxWidth} m wide.`)
        grid = to
      }
    }
    // A system RW_2 builds around the homes near its grid (Civilian Activity) goes where there are some, or RW_2 skips it.
    if (options.nearHomes && catalog.onHomes.systems.includes(type)) {
      const at = gridToPoint(grid)
      const settings = { ...Object.fromEntries((systemFor('instruction', type)?.settings ?? []).map((x) => [x.key, x.default])), ...made.overrides, ...author(type) }
      const radius = Number(settings.radius) || 150
      const homes = at ? options.nearHomes(at, radius, catalog.onHomes.maxMove) : undefined
      if (at && !homes) {
        leaveOut(type, name, `RW_2 needs a home within ${radius} m of it and the map shows none within ${catalog.onHomes.maxMove} m of ${grid}`)
        continue
      }
      if (homes && homes.distance > 0) {
        const to = gridOf(homes.pos)
        dropped.push(`${name}: moved ${homes.distance} m from ${grid} to ${to}, among the nearest homes, since the map shows none within ${radius} m of it.`)
        grid = to
      }
    }
    // A village the planner's own Civilian Activity, or another village's, already covers gets no second one.
    if (background.has(drafted)) {
      const here = gridToPoint(grid)
      if (here && mission.instructions.some((i) => i.type === CIVILIANS && gridToPoint(i.grid) && Math.hypot(gridToPoint(i.grid)![0] - here[0], gridToPoint(i.grid)![1] - here[1]) < villageRule.apartMetres)) continue
    }
    // A Boat Route in from the map edge and out by it, along the water.
    const ends = options.edgeWater && type === BOAT_ROUTE ? edgeEnds(drafted, grid, options.edgeWater, (p) => !insideBase(gridOf(p), bases), options.worldSize, options.waterPath, options.isWater) : undefined
    if (ends && 'fatal' in ends) {
      leaveOut(type, name, `${ends.fatal}`)
      continue
    }
    // Civilian boats likewise, their lane's grid moved to the edge and its trigger widened to match.
    const lane = options.edgeWater && options.waterPath && type === CIVILIAN_BOATS ? edgeLane(drafted, grid, options.edgeWater, options.waterPath, (p) => insideBase(gridOf(p), bases) !== undefined, options.isWater) : undefined
    const through = lane && 'grid' in lane ? lane : undefined
    if (lane && 'kept' in lane) dropped.push(`${name}: its boats start and end where they were planned, since ${lane.kept}.`)
    if (through) {
      dropped.push(`${name}: its boats come in from the map edge at ${through.grid} and go out by it at ${through.end}, ${through.waypoints.length} points along the water${drafted.loop ? ', passing through once instead of in a loop' : ''}.`)
      grid = through.grid
    }
    const route: DraftedInstruction = ends ? { ...drafted, ...ends.answers } : through ? { ...drafted, waypoints: through.waypoints, haltAt: through.haltAt, loop: false } : drafted
    const steered =
      !through && options.waterPath && catalog.steersStraight.systems.includes(type) && (route.waypoints ?? []).length > 0
        ? steeredRoute(grid, route, options.waterPath)
        : undefined
    if (steered) dropped.push(`${name}: its route laid along the water, ${steered.waypoints.length} points in place of ${(drafted.waypoints ?? []).length}, so its boats keep to the channel.`)
    // A convoy's start, points and end all on one stretch of road, or RW_2 skips it.
    const roads = options.roadChain && catalog.roadChain.systems.includes(type) ? onRoadChain(drafted, grid, { ...made.overrides, ...author(type) }, options.roadChain) : undefined
    if (roads && 'fatal' in roads) {
      leaveOut(type, name, `${roads.fatal}`)
      continue
    }
    if (roads) dropped.push(...roads.notes.map((n) => `${name}: ${n}.`))
    // A supply line's stashes beside a boat leg within reach of the water, or RW_2 skips the whole line.
    const lineSettings = { ...made.overrides, ...author(type) }
    const wet = options.nearWater && catalog.roadChain.stages.includes(type) && (drafted.stages ?? []).length > 0 ? stashesOnWater(drafted.stages ?? [], lineSettings, options.nearWater) : undefined
    if (wet && 'fatal' in wet) {
      leaveOut(type, name, `${wet.fatal}`)
      continue
    }
    if (wet) dropped.push(...wet.notes.map((n) => `${name}: ${n}.`))
    // Its stops beside a carry leg within reach of a trail, or the porters walk straight from them.
    const trailed = options.nearRoad && catalog.roadChain.stages.includes(type) && (drafted.stages ?? []).length > 0 ? stopsByTrails(wet ? wet.stages : (drafted.stages ?? []), lineSettings, options.nearRoad, options.nearWater, options.roadsJoin) : undefined
    if (trailed) dropped.push(...trailed.notes.map((n) => `${name}: ${n}.`))
    const lineStages = trailed ? trailed.stages : wet ? wet.stages : (drafted.stages ?? [])
    // Its truck legs likewise on roads, and out by another side of the map than it came in by.
    const trucks = options.roadChain && catalog.roadChain.stages.includes(type) && lineStages.length > 0 ? stagesOnRoads(lineStages, lineSettings, options.roadChain) : undefined
    if (trucks && 'fatal' in trucks) {
      leaveOut(type, name, `${trucks.fatal}`)
      continue
    }
    if (trucks) dropped.push(...trucks.notes.map((n) => `${name}: ${n}.`))
    // Its carry legs short enough for porters to finish in a night. A leg within the limit as the planner drafted it,
    // and over it only because the app moved a stop beside it (a stash to its water's bank, a stop onto a trail or a
    // road), is kept: the line is the planner's, and the few metres are the app's (e2e 22 December 2026, a road watch's
    // only traffic left out for a stash moved 148 m to the bank).
    const walk = options.footPath ?? (() => undefined)
    const longCarry = catalog.roadChain.stages.includes(type) && lineStages.length > 0 ? carryLegsTooLong(trucks ? trucks.stages : lineStages, walk) : undefined
    if (longCarry && carryLegsTooLong(drafted.stages ?? [], walk)) {
      leaveOut(type, name, longCarry)
      continue
    }
    if (longCarry) dropped.push(`${name}: kept, though ${longCarry}, since it was within that as planned and is over only by the stops the app moved.`)
    const answers = steered ? { ...route, waypoints: steered.waypoints, haltAt: steered.haltAt } : roads ? { ...drafted, ...roads.answers } : trucks ? { ...drafted, stages: trucks.stages } : trailed || wet ? { ...drafted, stages: lineStages } : route
    const character = drafted === objectiveMan ? options.objectiveMan : characterOf(drafted)
    const answered = applyAnswers(type, answers, { profileId, grid, overrides: made.overrides, random, composition: compositionById, fields: options.fields, nearWater: options.nearWater, cast, taken, ...(character ? { character } : {}) })
    if (answered.fatal) {
      leftOut.push({ system: type, name, reason: answered.fatal })
      dropped.push(`${name}: ${answered.fatal}.`)
      continue
    }
    dropped.push(...answered.problems.map((p) => `${name}: ${p}.`))
    // A composition that sets its own crash type (the CH-47 wreck: uh1) keeps it over the aircraft the planner named,
    // or a jet pilot and an ejector seat would come down beside a helicopter.
    if (placed?.overrides.crashType !== undefined && answered.overrides.crashType !== undefined) {
      if (answered.overrides.crashType !== placed.overrides.crashType) dropped.push(`${name}: its aircraft (${answered.overrides.crashType}) gives way to the crash type its composition needs (${placed.overrides.crashType}).`)
      delete answered.overrides.crashType
    }
    if (through) {
      const settings = { ...Object.fromEntries(system.settings.map((x) => [x.key, x.default])), ...made.overrides, ...author(type) }
      for (const key of ['triggerRadius', 'airRadius']) {
        const metres = settings[key]
        // 0 or less turns the air trigger off, and stays off.
        if (typeof metres === 'number' && metres > 0) answered.overrides[key] = metres + through.widen
      }
    }
    if (answered.informant) informants.set(made.id, answered.informant)
    // Anything still starting inside a base (a route's start or stop, or a site moved back in) is left out.
    const inBase = baseProblem({ type, scenery, grid, extra: answered.extra, overrides: answered.overrides }, bases)
    if (inBase) {
      leaveOut(type, name, `${inBase}`)
      continue
    }
    mission.instructions.push({
      ...made,
      extra: { ...made.extra, ...(placed?.extra ?? {}), ...answered.extra },
      ...(placed ? { composition: site!.id } : {}),
      ...(scenery ? { scenery: true, faction: '', tier: '' } : {}),
      ...(answered.people ? { people: answered.people } : {}),
      label: name.slice(0, 120),
      grid,
      entity: drafted === objectiveMan ? options.objectiveMan!.id : find(state, 'entity', drafted.entityId) ? drafted.entityId : null,
      // The author's chosen settings for this system (guidance/systems.json), never the model's.
      overrides: { ...(scenery ? {} : made.overrides), ...author(type), ...(placed?.overrides ?? {}), ...(scenery ? GENERIC_COMPOSITION.settings : {}), ...answered.overrides, ...(target && system.settings.some((s) => s.key === 'targetGrid') ? { targetGrid: target } : {}) },
      note: drafted.reason.trim()
    })
    if (background.has(drafted)) {
      const made = mission.instructions.at(-1)!
      made.background = true
      made.overrides = { ...made.overrides, ...(villageRule.settings as Record<string, SettingValue>) }
    }
  }
  // The background villages are said once, not one line each.
  if (background.size > 0) {
    const names = [...background].map((d) => `${d.name}:`)
    const kept = dropped.filter((d) => !names.some((n) => d.startsWith(n)))
    dropped.splice(0, dropped.length, ...kept)
    const placed = mission.instructions.filter((i) => i.background).length
    dropped.push(`The app placed Civilian Activity in ${placed} of the map's ${background.size} villages of ${villageRule.minHomes} or more homes, the people living there${placed < background.size ? ` (the others had no homes in reach or lie within ${villageRule.apartMetres} m of another)` : ''}.`)
  }
  for (const [id, informant] of informants) {
    const at = mission.instructions.find((i) => i.id === id)!
    const { conversation, items, problems } = conversationOf(informant, mission.instructions)
    at.extra = { ...at.extra, conversation, ...(items !== '[]' ? { items } : {}) }
    dropped.push(...problems.map((p) => `${at.label}: ${p}.`))
  }
  return { mission, dropped, leftOut }
}
