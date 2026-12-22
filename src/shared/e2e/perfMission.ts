import catalog from '../missionCatalog.json'
import { REGISTRY } from '../rw2/registry'
import { isExcluded } from '../assets'
import { ROUTE_MODES } from '../mapLibrary'
import { distance, findRoute, flatSitesNear, gridOf, nearest, positionOf, type Point, type Route, type Terrain } from '../mapSearch'
import { prisonersFor } from '../answers'
import { fitsSystem, GENERIC_COMPOSITION, type Composition } from '../compositions'
import type { DraftedInstruction, DraftReply } from '../aiDraft'
import type { ProfileId } from '../profiles'

// The performance test's mission (docs/E2E_TESTS.md, "Performance"): one of each RW_2 system the app can build, or
// several copies of some, each on ground that suits it and each in its own patch of the map, so that RW_2's runner
// can visit them one at a time and the server's load can be read before and after each one spawns. It is built
// without the AI: the app answers for the planner, and draftToMission turns the answer into instructions exactly as it
// does a planner's, with the author's settings, the enemy's classnames and the composition rules.
// It is test tooling: nothing here is used by the app itself.

// What kind of ground each system is put on (missionCatalog.json's placement, in short).
type Ground = 'trail' | 'road' | 'water' | 'village' | 'flat' | 'edgeRoad' | 'any'
const GROUND: Record<string, Ground> = {
  footPatrol: 'trail',
  civilianTrailPatrol: 'trail',
  nearAmbush: 'trail',
  wiretap: 'road',
  convoy: 'road',
  civilianTraffic: 'road',
  waterwayAmbush: 'water',
  boatRoute: 'water',
  waterwayAmbience: 'water',
  civilianActivity: 'village',
  kitCarson: 'village',
  // A truck from the map edge starts at the edge entry nearest its first stop (RW_2 fn_lrPlan), so the drop goes on a
  // road that entry reaches.
  logisticsRoute: 'edgeRoad',
  camp: 'flat',
  mobileMortar: 'flat',
  destroy: 'flat',
  destroyComms: 'flat',
  staticDefense: 'flat',
  photograph: 'flat',
  generic: 'flat',
  [GENERIC_COMPOSITION.id]: 'flat',
  hvt: 'flat',
  pow: 'flat',
  poo: 'flat'
}

// Systems set off only when OPFOR finds the players inside their zone. The run ends with a `contact` at each, and
// each gets an area patrol beside it so there is an OPFOR group within 800 m to find the player (TEST_HARNESS.md
// section 6: contact passes only then).
export const TRIGGERED = ['reinforcements', 'mountedQrf'] as const
const SPOTTER = 'areaPatrol'

// Every RW_2 instruction type, and whether the performance test spawns it or why not. A test fails when the
// registry gains a type that is in neither list, so a new system is never left out unnoticed.
export const PERF_TESTED: readonly string[] = catalog.systems.map((s) => s.id)
// The hub facilities RW_Test already places in Eden: always running, so they are part of every run's baseline.
export const PERF_IN_BASELINE = ['homeBase', 'intelTurnIn', 'areaArsenal', 'jip', 'spectator', 'stabo', 'aiCrew'] as const
// Placed by hand around objects in Eden; the app cannot build it from a grid. mobileAA (RW_2 0.9.32) is here only
// until the user decides whether the AI may draft it and it gets a missionCatalog.json entry.
export const PERF_HAND_PLACED = ['badCivi', 'mobileAA'] as const

export interface PerfCoverage {
  id: string
  label: string
  how: 'spawned' | 'baseline' | 'hand placed' | 'excluded' | 'unclassified'
}

export function perfCoverage(): PerfCoverage[] {
  return REGISTRY.systems
    .filter((s) => s.kind === 'instruction')
    .map((s) => ({
      id: s.id,
      label: s.label,
      how: isExcluded(s.id)
        ? 'excluded'
        : PERF_TESTED.includes(s.id)
          ? 'spawned'
          : (PERF_IN_BASELINE as readonly string[]).includes(s.id)
            ? 'baseline'
            : (PERF_HAND_PLACED as readonly string[]).includes(s.id)
              ? 'hand placed'
              : 'unclassified'
    }))
}

// The few map questions the plan asks, answered from one terrain.
export interface PerfMap {
  worldSize: number
  near(ground: Ground, p: Point, within: number): Point | undefined
  route(from: Point, to: Point, mode: 'foot' | 'vehicle' | 'boat'): Route | undefined
  // The way out for a Logistics Route dropping at a point chosen by near('edgeRoad'): a point just inside an edge
  // entry on another side of the map.
  logisticsExit?(drop: Point): Point | undefined
}

export function perfMapOf(terrain: Terrain): PerfMap {
  const list = (name: string) => terrain.lists[name] ?? []
  const roads = list('roads.lines')
  const water = list('water.lines')
  const wide = water.filter((l) => Number(l.data.minWidth ?? l.data.avgWidth ?? 0) >= ROUTE_MODES.boat.minWidth)
  const vehicleKinds: readonly string[] = ROUTE_MODES.vehicle.kinds
  const vehicleRoads = roads.filter((l) => l.kind !== undefined && vehicleKinds.includes(l.kind))
  const edges = list('roads.nodes').filter((n) => n.kind === 'mapEdge').flatMap((n): Point[] => { const at = positionOf(n); return at ? [at] : [] })
  const joined = (a: Point, b: Point) => {
    const r = findRoute(vehicleRoads, a, b, { maxSnap: 20 })
    return r !== undefined && r.start.offset <= 20 && r.end.offset <= 20
  }
  // A drop for a Logistics Route about 400 m in from a map edge entry along the roads, where both of RW_2's truck legs
  // can drive (fn_lrPlan): in from the edge entry nearest the drop, and out to the nearest entry more than 1 km away.
  const nearestOf = (at: Point, list: Point[]) => [...list].sort((a, b) => distance(a, at) - distance(b, at))[0]
  // RW_2's side of the map for a point (fn_lrPlan _fnc_side): the nearest edge, south, west, north or east.
  const side = ([x, y]: Point) => {
    const gaps = [y, x, terrain.worldSize - y, terrain.worldSize - x]
    return gaps.indexOf(Math.min(...gaps))
  }
  // A Logistics Route RW_2 can drive (fn_lrPlan): trucks in from one side of the map and out by another, on roads that
  // join up. The first truck comes in by the edge entry nearest the drop; the last leaves by the entry nearest its last
  // point that is more than 1 km from the drop. So the drop is midway along a road between entries on two sides, and
  // the way out passes a point 200 m short of the far entry. On Tien Giang only two such roads exist, both in the west.
  let crossings: Route[] | undefined
  const logistics = (p: Point): { drop: Point; exitVia: Point } | undefined => {
    crossings ??= edges.flatMap((a, i) => edges.slice(i + 1).flatMap((b) => {
      if (side(a) === side(b)) return []
      const r = findRoute(vehicleRoads, a, b, { maxSnap: 20 })
      return r && r.distance >= 2500 ? [r] : []
    }))
    for (const r of [...crossings].sort((x, y) => distance(x.points[0]!, p) - distance(y.points[0]!, p))) {
      for (const way of [r.points, [...r.points].reverse()]) {
        const at = (metres: number) => {
          let walked = 0
          return way.find((q, i) => (walked += i > 0 ? distance(way[i - 1]!, q) : 0) >= metres) ?? way.at(-1)!
        }
        for (const share of [0.5, 0.4, 0.6, 0.3, 0.7]) {
          const drop = at(r.distance * share)
          const exitVia = at(r.distance - 200)
          const into = nearestOf(drop, edges)!
          const exit = nearestOf(exitVia, edges.filter((e) => distance(e, drop) > 1000))
          if (exit && side(into) !== side(exit) && joined(into, drop) && joined(exitVia, exit)) return { drop, exitVia }
        }
      }
    }
    return undefined
  }
  return {
    worldSize: terrain.worldSize,
    logisticsExit: (drop) => logistics(drop)?.exitVia,
    near(ground, p, within) {
      if (ground === 'any') return p
      if (ground === 'edgeRoad') return logistics(p)?.drop
      if (ground === 'trail' || ground === 'road') {
        // Roads are what vehicles drive (most of Tien Giang's are unmarked trails, HIDE), trails what men walk.
        const kinds: string[] = ground === 'trail' ? [...ROUTE_MODES.foot.kinds] : [...ROUTE_MODES.vehicle.kinds]
        return nearest(roads, p, { kinds, maxDistance: within, limit: 1 })[0]?.pos
      }
      if (ground === 'water') return nearest(wide, p, { maxDistance: within, limit: 1 })[0]?.pos
      if (ground === 'village') {
        const v = nearest(list('buildings.villages'), p, { maxDistance: within, limit: 1 })[0]
        return v ? (positionOf(v.feature) ?? v.pos) : undefined
      }
      return flatSitesNear(list('flatAreas.sites'), p, { within, minRadius: 0, limit: 1 })[0]?.pos
    },
    route(from, to, mode) {
      const rule = ROUTE_MODES[mode]
      if (rule.network === 'water') return findRoute(water, from, to, { allow: (line) => Number(line.data.minWidth ?? 0) >= rule.minWidth })
      const kinds: readonly string[] = rule.kinds
      return findRoute(roads, from, to, { allow: (line) => line.kind !== undefined && kinds.includes(line.kind) })
    }
  }
}

export interface PerfOptions {
  // The systems to spawn (default every one the app can build). Unknown ids are listed in `skipped`.
  systems?: string[]
  // How many of each, each in its own patch, so a system's load is large enough to stand out (default 1).
  copies?: number
  // Metres between the patches (default 1200).
  spacing?: number
  profileId?: ProfileId
  // Convoys, Logistics Routes and Wiretaps answered roughly, as a planner would (straight-line points, a drop on any road, no
  // exit chosen), so draftToMission's road checks (onRoadChain, stagesOnRoads) do the fixing and are what is tested.
  asPlanner?: boolean
  // Grids to put the systems at, as a planner would, in place of the patches: each system once at each grid (copies
  // is then ignored), so the app's own moves off roads and water (clearSpot) are what is tested at ground chosen for it.
  grids?: string[]
  // The compositions this campaign may use (compositionsIn). Each system that takes one is given one that fits, a
  // different one for each copy or grid in turn, so the author's compositions are spawned as a planner would use them.
  // Hand-made wrecks are left out, as the planner never gets them. Empty or absent: the mod's own sites throughout.
  library?: Composition[]
  // Every composition in the library on the map once: those not already given to a system above each go to a patch of
  // their own, as the first system their card names (or a Generic Composition when it names none).
  everyComposition?: boolean
}

export interface PerfPlan {
  reply: DraftReply
  // Grids to `contact` after the tour, one per triggered system placed.
  contacts: string[]
  // Instructions that are there only to make a contact work (the area patrol beside each triggered system), by name.
  helpers: string[]
  // Systems asked for that could not be placed, and why.
  skipped: string[]
  // Which composition each instruction was given, as "name: id".
  compositions: string[]
}

const g = (p: Point) => gridOf([Math.round(p[0]), Math.round(p[1])])
// The middle of an 8-digit grid's 10 m square.
const gridPoint = (grid: string): Point | undefined => (/^\d{8}$/.test(grid) ? [Number(grid.slice(0, 4)) * 10 + 5, Number(grid.slice(4)) * 10 + 5] : undefined)

export function perfDraft(map: PerfMap, options: PerfOptions = {}): PerfPlan {
  const copies = Math.max(1, Math.floor(options.copies ?? 1))
  let spacing = Math.max(500, options.spacing ?? 1200)
  const wanted = options.systems?.length ? options.systems : [...PERF_TESTED]
  const skipped: string[] = []
  const systems = wanted.filter((id) => {
    if (PERF_TESTED.includes(id)) return true
    skipped.push(`${id}: not a system the app can build from a grid.`)
    return false
  })
  // Patches across the map, a margin in from the edge, from the middle outwards so a small test stays together.
  // The hardest grounds first, so water and villages get the patches that have them.
  const order = ['edgeRoad', 'water', 'village', 'road', 'trail', 'flat', 'any']
  // The compositions a system may be given: those whose card names it, and for a Generic Composition any (those whose
  // card names it first).
  const library = (options.library ?? []).filter((c) => c.state !== 'destroyed')
  const fitting = (id: string) =>
    id === GENERIC_COMPOSITION.id ? [...library].sort((a, b) => Number(b.fits.includes(id)) - Number(a.fits.includes(id))) : library.filter((c) => fitsSystem(c, id))
  const siteFor = (id: string, n: number): string | undefined => {
    const list = fitting(id)
    return list.length > 0 ? list[(n - 1) % list.length]!.id : undefined
  }
  type Item = { id: string; n: number; composition?: string }
  const byGround = (a: Item, b: Item) => order.indexOf(GROUND[a.id] ?? 'any') - order.indexOf(GROUND[b.id] ?? 'any')
  const queue: Item[] = systems.flatMap((id) => Array.from({ length: copies }, (_, n) => ({ id, n: n + 1, composition: siteFor(id, n + 1) }))).sort(byGround)
  const placed: (Item & { at: Point; cell: Point })[] = []
  const given = (options.grids ?? []).map((grid) => ({ grid, at: gridPoint(grid) }))
  for (const bad of given.filter((x) => !x.at)) skipped.push(`${bad.grid}: not an 8-digit grid.`)
  const pinned = given.filter((x): x is { grid: string; at: Point } => x.at !== undefined)
  if (pinned.length > 0) {
    queue.length = 0
    for (const id of systems) for (const [n, x] of pinned.entries()) placed.push({ id, n: n + 1, composition: siteFor(id, n + 1), at: x.at, cell: x.at })
    if (options.everyComposition) skipped.push('Every composition: not with --at, which puts only the systems asked for at the grids given.')
  } else if (options.everyComposition) {
    // The rest of the library, each composition as the first system its card names that the app can build.
    const taken = new Set(queue.map((x) => x.composition))
    const counts = new Map(systems.map((id) => [id, copies]))
    for (const c of library.filter((x) => !taken.has(x.id))) {
      const id = c.fits.find((s) => PERF_TESTED.includes(s)) ?? GENERIC_COMPOSITION.id
      const n = (counts.get(id) ?? 0) + 1
      counts.set(id, n)
      queue.push({ id, n, composition: c.id })
    }
    queue.sort(byGround)
  }
  const margin = Math.min(800, map.worldSize / 10)
  const centre: Point = [map.worldSize / 2, map.worldSize / 2]
  const cellsAt = (step: number) => {
    const list: Point[] = []
    for (let x = margin; x <= map.worldSize - margin; x += step) for (let y = margin; y <= map.worldSize - margin; y += step) list.push([x, y])
    return list
  }
  // The whole library needs more patches than the usual spacing gives: closer, down to 500 m, until there are half as
  // many again as instructions (not every patch has the ground a system needs), unless a spacing was asked for.
  if (options.everyComposition && options.spacing === undefined) {
    while (spacing > 500 && cellsAt(spacing).length < queue.length * 1.5) spacing = Math.max(500, spacing - 100)
  }
  const cells = cellsAt(spacing).sort((a, b) => distance(a, centre) - distance(b, centre))
  const used = new Set<number>()
  for (const item of queue) {
    const ground = options.asPlanner && item.id === 'logisticsRoute' ? 'road' : (GROUND[item.id] ?? 'any')
    let found: { i: number; at: Point } | undefined
    for (const [i, cell] of cells.entries()) {
      if (used.has(i)) continue
      const at = map.near(ground, cell, spacing / 2)
      if (at) {
        found = { i, at }
        break
      }
    }
    if (!found) {
      skipped.push(`${item.id} (copy ${item.n}): no patch of the map left with ${ground === 'any' ? 'room' : `${ground} ground`} for it.`)
      continue
    }
    used.add(found.i)
    placed.push({ ...item, at: found.at, cell: cells[found.i]! })
  }
  // The tour goes in the order the systems were asked for, then any added for the rest of the library.
  const rank = (id: string) => (systems.includes(id) ? systems.indexOf(id) : systems.length + PERF_TESTED.indexOf(id))
  placed.sort((a, b) => rank(a.id) - rank(b.id) || a.n - b.n)
  const several = new Set(placed.filter((x, i) => placed.findIndex((y) => y.id === x.id) !== i).map((x) => x.id))

  const instructions: DraftedInstruction[] = []
  const contacts: string[] = []
  const helpers: string[] = []
  const prisoner = prisonersFor(options.profileId)[0]
  // A point about 1.5 km from p, towards the middle of the map, for a route's far end or a mortar's target.
  const away = (p: Point, metres = 1500): Point => {
    const d = distance(p, centre) || 1
    const k = Math.min(metres, d) / d
    return d < 200 ? [p[0] + metres, p[1]] : [p[0] + (centre[0] - p[0]) * k, p[1] + (centre[1] - p[1]) * k]
  }
  const compositions: string[] = []
  for (const { id, n, at, composition } of placed) {
    const name = copies > 1 || pinned.length > 1 || several.has(id) ? `Perf ${id} ${n}` : `Perf ${id}`
    const base: DraftedInstruction = { system: id, name, grid: g(at), targetGrid: null, faction: null, tier: null, entityId: null, composition: composition ?? null, compositionTarget: null, reason: 'Performance test.' }
    if (composition) compositions.push(`${name}: ${composition}`)
    const route = (mode: 'vehicle' | 'boat') => map.route(at, away(at), mode)
    const along = (r: Route | undefined, count: number) => (r ? Array.from({ length: count }, (_, k) => r.points[Math.floor(((k + 1) * (r.points.length - 1)) / (count + 1))]!).map(g) : [])
    switch (id) {
      case 'convoy': {
        if (options.asPlanner) {
          // A start near a road, two points on the straight line towards the middle, out by the map edge.
          const far = away(at, 2000)
          const on = (k: number): Point => [at[0] + (far[0] - at[0]) * k, at[1] + (far[1] - at[1]) * k]
          instructions.push({ ...base, grid: g(at), startGrid: '', endGrid: 'edge', waypoints: [g(on(0.4)), g(on(0.8))] })
          break
        }
        const r = route('vehicle')
        // The start where the route joins the roads: RW_2 snaps the start to the nearest road, which may be a piece that
        // joins nothing (overnight 2026-11-25: a start 1.2 km from the route's network).
        const start = r ? r.start.grid : g(at)
        instructions.push({ ...base, grid: start, startGrid: start, endGrid: r ? r.end.grid : 'edge', waypoints: along(r, 2) })
        break
      }
      case 'boatRoute': {
        const r = route('boat')
        instructions.push({ ...base, waypoints: r ? [...along(r, 2), r.end.grid] : [], haltAt: [], startGrid: '', endGrid: r ? '' : 'edge' })
        break
      }
      case 'waterwayAmbience': {
        const r = route('boat')
        instructions.push({ ...base, waypoints: r ? [...along(r, 2), r.end.grid] : [g(away(at, 300)), g(away(at, 600))], haltAt: [], loop: false })
        break
      }
      case 'wiretap':
        // As a planner might: 150 m off the trail, so the app's road snap (onRoad) is what is tested.
        instructions.push({ ...base, grid: options.asPlanner ? g([at[0] + 150, at[1]]) : g(at) })
        break
      case 'mobileMortar':
      case 'poo':
        instructions.push({ ...base, targetGrid: g(away(at, 1500)) })
        break
      case 'staticDefense':
        // A pair of guns, 80 m apart.
        instructions.push({ ...base, sites: [g(at), g([at[0] + 80, at[1]])] })
        break
      case 'logisticsRoute': {
        // The shortest chain RW_2 runs: a truck in from the edge, a drop here, a truck out to the edge.
        const exit = options.asPlanner ? undefined : map.logisticsExit?.(at)
        instructions.push({
          ...base,
          stages: [
            { type: 'truck', from: 'edge', to: null, grid: null, waypoints: null, composition: null, waitSeconds: null },
            { type: 'drop', from: null, to: null, grid: g(at), waypoints: null, composition: null, waitSeconds: 90 },
            // Out by an entry on another side of the map: RW_2 skips one that enters and leaves on the same side.
            // `from` is given here as the AI planner sometimes does: a leg after a stop starts at the stop, so the
            // app must leave it out of the import (buildStages in answers.ts), or RW_2 warns it is ignored.
            { type: 'truck', from: 'edge', to: 'edge', grid: null, waypoints: exit ? [g(exit)] : null, composition: null, waitSeconds: null }
          ]
        })
        break
      }
      case 'pow':
        instructions.push({ ...base, prisoners: prisoner ? [{ classname: prisoner, name: null }] : [] })
        break
      case 'kitCarson':
        instructions.push({ ...base, informant: { name: 'Perf informant', lines: [{ id: 'hello', ask: 'Anything to tell us?', reply: 'Nothing today.', requires: [], payment: null, tipAbout: null }] } })
        break
      default:
        instructions.push(base)
    }
    if ((TRIGGERED as readonly string[]).includes(id)) {
      contacts.push(g(at))
      const helper = `${name} spotter`
      helpers.push(helper)
      instructions.push({ ...base, system: SPOTTER, name: helper, grid: g([at[0] + 150, at[1]]), composition: null })
    }
  }
  return {
    reply: { title: 'Performance test', concept: `One of each RW_2 system${copies > 1 ? ` (${copies} copies each)` : ''}, visited in turn to measure the server's load.`, instructions },
    contacts,
    helpers,
    skipped,
    compositions
  }
}
