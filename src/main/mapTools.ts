import { roadsideWrecks, WRECKS, type How, type Loss, type RoadsideWreck, type WreckStage } from '../shared/aftermath'
import { ROUTE_MODES, type MapLayers, type MapProbe, type Nearby, type RouteMode } from '../shared/mapLibrary'
import {
  alongPath,
  distanceTo,
  edgeWater,
  findRoute,
  fieldsNear,
  flatSitesNear,
  type FieldRow,
  gridOf,
  homesSpot,
  nearest,
  networkParts,
  offRoadSpot,
  onFlatSite,
  nearestClearSpot,
  flatClearSpots,
  ringReach,
  type Ring,
  siteClearOf,
  type ClearSpot,
  type OffRoadSpot,
  pointsOf,
  positionOf,
  roadChain,
  type RoadChain,
  type RoadChainOptions,
  summarizeArea,
  summarizeSquares,
  type Found,
  type Point,
  type Route,
  type SquareSummary,
  type Terrain
} from '../shared/mapSearch'
import { waterFrom } from '../shared/groundChecks'
import type { MapFeature } from '../shared/rw2/mapIndex'
import type { MapStore } from './storage/mapStore'

// How far a site with no flat site clear within 300 m may go to the nearest dry flat site (clearSpot).
export const FAR_MOVE = 1000

// How many of the nearest clear flat sites a Mobile Mortar's ring is weighed at (clearSpot's `ring`).
const RING_CHOICES = 40

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const round = (points: Point[]): Point[] => points.map(([x, y]) => [Math.round(x), Math.round(y)])

// Answers questions about a terrain from the map library: what is at a point, how to get from one point to
// another, what the whole map holds. The Map Library screen uses it now; the campaign engine's map tools will
// call the same methods. A terrain is read from its file once and kept until its data is imported again.
export class MapTools {
  private readonly loaded = new Map<string, { stamp: string; terrain: Terrain; checkedAt: number; imports: number }>()

  constructor(private readonly maps: MapStore) {}

  terrain(worldName: string): Terrain | undefined {
    const key = worldName.toLowerCase()
    // A placement asks hundreds of times in a row: the map's file is looked at again only when this app imported a
    // map since, or a second has passed (another copy of the app may have imported it).
    const kept = this.loaded.get(key)
    const now = Date.now()
    if (kept && kept.imports === this.maps.imports && now - kept.checkedAt < 1000) return kept.terrain
    const map = this.maps.get(worldName)
    if (!map) return undefined
    const stamp = map.sections.map((s) => `${s.name}@${s.importedAt}`).join()
    const cached = this.loaded.get(key)
    if (cached?.stamp === stamp) {
      this.loaded.set(key, { ...cached, checkedAt: now, imports: this.maps.imports })
      return cached.terrain
    }
    const terrain = this.maps.terrain(worldName)
    if (terrain) this.loaded.set(key, { stamp, terrain, checkedAt: now, imports: this.maps.imports })
    return terrain
  }

  // The terrain's features in the simplest form the map view needs to draw them.
  layers(worldName: string): MapLayers | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const list = (name: string) => terrain.lists[name] ?? []
    const positions = (features: MapFeature[]) =>
      features.flatMap((f) => {
        const pos = positionOf(f)
        return pos ? [pos] : []
      })
    return {
      worldSize: terrain.worldSize,
      roads: list('roads.lines').map((f) => ({ kind: f.kind ?? '', points: round(pointsOf(f)) })),
      water: list('water.lines').map((f) => ({ width: num(f.data.avgWidth), points: round(pointsOf(f)) })),
      buildings: round(positions(list('buildings.buildings'))),
      villages: list('buildings.villages').flatMap((f) => {
        const pos = positionOf(f)
        return pos ? [{ pos, name: typeof f.data.name === 'string' ? f.data.name : '', homes: num(f.data.homes) }] : []
      }),
      fields: list('fields.fields').flatMap((f) => (Array.isArray(f.data.corners) ? [round(pointsOf({ data: { points: f.data.corners } }))] : [])),
      flatSites: flatSitesNear(list('flatAreas.sites'), [0, 0], { within: Infinity, limit: Infinity }).map((s) => ({ pos: s.pos, radius: s.radius }))
    }
  }

  // The fields near a point (Civilian Activity's field workers use them).
  fields(worldName: string, pos: Point, within: number): FieldRow[] {
    const terrain = this.terrain(worldName)
    return terrain ? fieldsNear(terrain.lists['fields.fields'] ?? [], pos, within) : []
  }

  // The roads, waterways and buildings near enough to a point to matter for placing a site there.
  private around(terrain: Terrain, pos: Point, reach: number) {
    // Measured to the edge, not the centre line, so a wide river whose bank is near is not left out.
    const halfWidth = (f: MapFeature) => Math.max(num(f.data.width), num(f.data.avgWidth)) / 2
    const near = (name: string) => (terrain.lists[name] ?? []).filter((f) => (distanceTo(f, pos) ?? Infinity) - halfWidth(f) <= reach)
    const buildings = near('buildings.buildings').flatMap((f) => {
      const at = positionOf(f)
      return at ? [at] : []
    })
    return { roads: near('roads.lines'), water: near('water.lines'), buildings }
  }

  // A spot this many metres off the nearest road or trail (any kind), for trucks pulled off under the trees. The
  // site's edge stays `gap` metres from every road and waterway, and no building stands within its cleared ground
  // (the mod clears trees and bushes, never buildings).
  offRoad(worldName: string, pos: Point, metres: number, radius: number, gap: number): OffRoadSpot | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const reach = 500 + metres + radius + 200
    const { roads, water, buildings } = this.around(terrain, pos, reach)
    const apart = siteClearOf(roads, water, radius, gap)
    // On dry ground by the index's flat sites: the water list misses the hollows RW_2 sees as water (a truck park put
    // 40 m off a road at 03040372 on Tien Giang, 63 m from any flat site, was skipped as on water, 2 December 2026).
    // Where no square beside the nearest stretches is on one, the flat sites themselves that far off a road are tried.
    const sites = (terrain.lists['flatAreas.sites'] ?? []).filter((f) => {
      const at = positionOf(f)
      return !!at && Math.hypot(at[0] - pos[0], at[1] - pos[1]) <= reach
    })
    const dry = onFlatSite(sites)
    const clear = (q: Point) => apart(q) && dry(q) && buildings.every((b) => Math.hypot(b[0] - q[0], b[1] - q[1]) >= radius + 3)
    const fallback = sites.flatMap((f) => {
      const at = positionOf(f)
      return at ? [at] : []
    })
    return offRoadSpot(roads, pos, metres, { clear, fallback })
  }

  // The nearest spot to a point where a site of this radius has its edge `gap` metres from every road, trail and
  // waterway, and no building in its cleared ground (the mod never clears buildings). A flat site from the Map Index
  // comes first, because RW_2 measured it on dry ground and the water list misses ponds and shallow or narrow water
  // (the mod skips an objective whose grid is on water): within 300 m, then out to FAR_MOVE; any clear grid square
  // within 300 m only when no flat site within FAR_MOVE passes.
  // `avoid`: spots already taken (another gun of the same pair), which the result keeps `apart` metres from.
  // `flatOnly`: only the Map Index's flat sites, which RW_2 measured on dry ground (the water list misses ponds and
  // hollows), never a plain grid square; undefined when none in reach passes.
  // `ring`: for a Mobile Mortar, the ring RW_2 rolls its firing spots in. Of the flat sites that pass (the nearest
  // RING_CHOICES within 300 m, or else within FAR_MOVE), the one with the most flat, dry ground in its ring that the
  // crew can walk to without crossing a waterway (`ringReach`), the nearest of those that tie. A ranking, never a
  // reason to move further or to leave a mortar out.
  clearSpot(worldName: string, pos: Point, radius: number, gap: number, avoid: Point[] = [], awayBy = 0, flatOnly = false, ring?: Ring): ClearSpot | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const maxMove = 300
    const { roads, water, buildings } = this.around(terrain, pos, maxMove + radius + gap + 200)
    const apart = siteClearOf(roads, water, radius, gap)
    const clear = (q: Point) =>
      apart(q) && buildings.every((b) => Math.hypot(b[0] - q[0], b[1] - q[1]) >= radius + 3) && avoid.every((a) => Math.hypot(a[0] - q[0], a[1] - q[1]) >= awayBy)
    const sites = terrain.lists['flatAreas.sites'] ?? []
    const best = (spots: ClearSpot[], within: number): ClearSpot | undefined => {
      if (!ring || spots.length < 2) return spots[0]
      const water = this.around(terrain, pos, within + ring.max).water
      const scored = spots.map((spot) => ({ spot, reach: ringReach(sites, water, spot.pos, ring) }))
      return scored.reduce((a, b) => (b.reach > a.reach ? b : a)).spot
    }
    const flat = best(flatClearSpots(sites, pos, clear, { maxMove, limit: ring ? RING_CHOICES : 1 }), maxMove)
    if (flat || flatOnly) return flat
    // No flat site clear within 300 m: the nearest dry flat site out to a kilometre comes before any plain grid
    // square, since a plain square may be a pond or hollow RW_2 sees as water and the index does not (a Mobile
    // Mortar moved to such a square at 07280089 on Tien Giang was skipped, test of 2026-12-01). This also takes a
    // grid out of a river a kilometre wide.
    const wider = this.around(terrain, pos, FAR_MOVE + radius + gap + 200)
    const apartFar = siteClearOf(wider.roads, wider.water, radius, gap)
    const clearFar = (q: Point) =>
      apartFar(q) &&
      wider.buildings.every((b) => Math.hypot(b[0] - q[0], b[1] - q[1]) >= radius + 3) &&
      avoid.every((a) => Math.hypot(a[0] - q[0], a[1] - q[1]) >= awayBy)
    const far = best(flatClearSpots(sites, pos, clearFar, { maxMove: FAR_MOVE, limit: ring ? RING_CHOICES : 1 }), FAR_MOVE)
    if (far) return far
    // No flat site within a kilometre either: any clear grid square within 300 m, the last resort.
    return nearestClearSpot(pos, clear, { maxMove })
  }

  // Wrecks lost on a road or route, set beside the road where each was lost (aftermath.ts), clear of water and of
  // buildings; boats at the bank. Without the terrain each is left where it was lost.
  roadside(worldName: string, losses: Loss[], how: How, stage: WreckStage, seed: string): RoadsideWreck[] {
    const terrain = this.terrain(worldName)
    if (!terrain || losses.length === 0) return roadsideWrecks({ seed, losses, roads: [], how, stage })
    const reach = WRECKS.roadside.maxMove + 100
    const xs = losses.map((l) => l.at[0])
    const ys = losses.map((l) => l.at[1])
    const centre: Point = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
    const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2
    const { roads, water, buildings } = this.around(terrain, centre, reach + spread)
    const dry = siteClearOf([], water, 0, 2)
    const clear = (q: Point) => dry(q) && buildings.every((b) => Math.hypot(b[0] - q[0], b[1] - q[1]) >= 8)
    return roadsideWrecks({ seed, losses, roads, water, how, stage, clear })
  }

  // What the map data says about one point.
  probe(worldName: string, pos: Point): MapProbe | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const list = (name: string) => terrain.lists[name] ?? []
    const near = (found: Found | undefined, name: (f: MapFeature) => string): Nearby | undefined =>
      found && { name: name(found.feature), pos: found.pos, grid: found.grid, distance: Math.round(found.distance), bearing: found.bearing }
    const sx = Math.floor(pos[0] / 1000) * 1000
    const sy = Math.floor(pos[1] / 1000) * 1000
    const water = nearest(list('water.lines'), pos, { limit: 1 })[0]
    const waterNear = near(water, () => 'water')
    return {
      pos,
      grid: gridOf(pos),
      square: String(sx / 1000).padStart(2, '0') + String(sy / 1000).padStart(2, '0'),
      area: summarizeArea(terrain, [sx, sy, sx + 1000, sy + 1000]),
      flatSites: flatSitesNear(list('flatAreas.sites'), pos, { within: 500, limit: 5 }),
      village: near(nearest(list('buildings.villages'), pos, { limit: 1 })[0], (f) =>
        typeof f.data.name === 'string' && f.data.name !== '' ? f.data.name : 'unnamed village'
      ),
      water: waterNear && { ...waterNear, width: num(water!.feature.data.avgWidth) },
      road: near(nearest(list('roads.lines'), pos, { limit: 1 })[0], (f) => f.kind ?? 'road')
    }
  }

  // The shortest way between two points on foot, by vehicle or by boat.
  route(worldName: string, from: Point, to: Point, mode: RouteMode): Route | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const rule = ROUTE_MODES[mode]
    if (rule.network === 'water') {
      return findRoute(terrain.lists['water.lines'] ?? [], from, to, { allow: (line) => num(line.data.minWidth) >= rule.minWidth })
    }
    const kinds: readonly string[] = rule.kinds
    return findRoute(terrain.lists['roads.lines'] ?? [], from, to, { allow: (line) => line.kind !== undefined && kinds.includes(line.kind) })
  }

  // The Map Index's villages: where, their name (often none) and how many homes each has.
  villages(worldName: string): { pos: Point; name: string; homes: number }[] {
    const terrain = this.terrain(worldName)
    return (terrain?.lists['buildings.villages'] ?? []).flatMap((f) => {
      const pos = positionOf(f)
      return pos ? [{ pos, name: typeof f.data.name === 'string' ? f.data.name : '', homes: num(f.data.homes) }] : []
    })
  }

  // Where a boat leaves the map by water from a point (edgeWater in mapSearch.ts), over the water a boat may use.
  // `accept` and `avoid` as edgeWater takes them.
  edgeWater(worldName: string, from: Point, accept?: (p: Point) => boolean, avoid?: Point): { pos: Point; path: Point[]; distance: number } | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const rule = ROUTE_MODES.boat
    return edgeWater(terrain.lists['water.lines'] ?? [], from, terrain.worldSize, { allow: (line) => num(line.data.minWidth) >= rule.minWidth, accept, avoid })
  }

  // A test for water on a map (waterFrom in groundChecks.ts); undefined when the terrain is not in the library.
  isWater(worldName: string): ((p: Point) => boolean) | undefined {
    const terrain = this.terrain(worldName)
    return terrain && waterFrom(terrain.lists['water.lines'] ?? [])
  }

  // A chain of stops RW_2 drives between on the roads (a Convoy), checked and moved onto one connected stretch of
  // road the way RW_2 plans it (roadChain in mapSearch.ts). Undefined when the terrain is not in the library.
  roadChain(worldName: string, from: Point | 'edge', anchor: Point, stops: Point[], to: Point | 'edge', options: Omit<RoadChainOptions, 'worldSize'>): RoadChain | string | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    return roadChain(terrain.lists['roads.lines'] ?? [], from, anchor, stops, to, { ...options, worldSize: terrain.worldSize })
  }

  // The point on the nearest road of these kinds (the Map Index's own: MAIN ROAD, ROAD, TRACK, HIDE, TRAIL) within
  // `within` metres, for a system RW_2 builds on the road nearest its grid. Undefined when none, or the map is unknown.
  nearRoad(worldName: string, pos: Point, kinds: readonly string[], within: number): { pos: Point; distance: number } | undefined {
    const terrain = this.terrain(worldName)
    const found = terrain ? nearest(terrain.lists['roads.lines'] ?? [], pos, { kinds: [...kinds], maxDistance: within, limit: 1 })[0] : undefined
    return found ? { pos: found.pos, distance: found.distance } : undefined
  }

  // Whether the nearest road of these kinds within `within` metres of a and of b are joined, as RW_2 routes a carry
  // leg's porters between two points (fn_lrPlan: rnSnap each, then rnRoute between the two). False when either has
  // none, or the map is unknown.
  roadsJoin(worldName: string, a: Point, b: Point, kinds: readonly string[], within: number): boolean {
    const terrain = this.terrain(worldName)
    if (!terrain) return false
    const key = `${worldName}|${[...kinds].sort().join(',')}`
    let network = this.networks.get(key)
    if (!network || network.terrain !== terrain) {
      const lines = (terrain.lists['roads.lines'] ?? []).filter((l) => l.kind !== undefined && kinds.includes(l.kind))
      network = { terrain, lines, partOf: networkParts(lines) }
      this.networks.set(key, network)
    }
    const [na, nb] = [nearest(network.lines, a, { maxDistance: within, limit: 1 })[0], nearest(network.lines, b, { maxDistance: within, limit: 1 })[0]]
    if (!na || !nb) return false
    const [pa, pb] = [network.partOf(na.feature), network.partOf(nb.feature)]
    return pa !== undefined && pa === pb
  }
  private readonly networks = new Map<string, { terrain: unknown; lines: MapFeature[]; partOf: (line: MapFeature) => string | undefined }>()

  // The nearest point, within `within` metres, on a waterway whose whole width (the Map Index's minWidth to maxWidth)
  // lies between these, for a system RW_2 builds only on a channel of that width. RW_2 measures the water around the
  // exact point (fn_wyReach: rays out to 60 m, the shortest crossing is the width), so a point near the line's ends
  // or near another waterway (a junction, a pool, a wide reach) reads wider: such points are not used. Undefined
  // when none, or the map is unknown.
  nearChannel(worldName: string, pos: Point, minWidth: number, maxWidth: number, within: number): { pos: Point; distance: number } | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const lines = terrain.lists['water.lines'] ?? []
    const width = (f: MapFeature) => num(f.data.maxWidth) || num(f.data.avgWidth) || num(f.data.width)
    const fits = (f: MapFeature) => {
      const most = width(f)
      const least = num(f.data.minWidth) || most
      return most > 0 && most <= maxWidth && least >= minWidth
    }
    const reach = 60
    let best: { pos: Point; distance: number } | undefined
    for (const line of lines) {
      if (!fits(line) || (distanceTo(line, pos) ?? Infinity) > within) continue
      const points = pointsOf(line)
      if (points.length < 2) continue
      const ends = [points[0]!, points.at(-1)!]
      const others = lines.filter((f) => f !== line && (distanceTo(f, pos) ?? Infinity) <= within + 300)
      for (const q of alongPath(points, 10)) {
        const d = Math.hypot(q[0] - pos[0], q[1] - pos[1])
        if (d > within || (best && d >= best.distance)) continue
        if (ends.some((e) => Math.hypot(e[0] - q[0], e[1] - q[1]) < reach + 20)) continue
        if (others.some((f) => (distanceTo(f, q) ?? Infinity) - width(f) / 2 < reach + 20)) continue
        best = { pos: q, distance: d }
      }
    }
    return best
  }

  // The nearest point on any waterway within `within` metres, with the Map Index's narrowest and average width for
  // that whole line (a Logistics Route stash beside a boat leg). Undefined when none, or the map is unknown.
  nearWater(worldName: string, pos: Point, within: number): { pos: Point; distance: number; least: number; average: number } | undefined {
    const terrain = this.terrain(worldName)
    const found = terrain ? nearest(terrain.lists['water.lines'] ?? [], pos, { maxDistance: within, limit: 1 })[0] : undefined
    if (!found) return undefined
    const average = num(found.feature.data.avgWidth) || num(found.feature.data.width) || num(found.feature.data.minWidth)
    const least = num(found.feature.data.minWidth) || average
    return { pos: found.pos, distance: found.distance, least, average }
  }

  // Where a system that needs homes within `radius` of its grid should stand (Civilian Activity: RW_fnc_caHomes skips a
  // village with none). Homes are the Map Index's buildings of role "home", decided the way RW_2 decides them
  // (RW_fnc_biRole). The point itself (distance 0) when a home is already in reach; otherwise the middle of the homes
  // around the nearest home within `within` metres; undefined when there is none that near. A map not in the library
  // leaves the point alone.
  nearHomes(worldName: string, pos: Point, radius: number, within: number): { pos: Point; distance: number } | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return { pos, distance: 0 }
    const homes = (terrain.lists['buildings.buildings'] ?? []).flatMap((f) => {
      const at = positionOf(f)
      return at && (f.kind === 'home' || f.data.role === 'home') ? [at] : []
    })
    return homesSpot(homes, pos, radius, within)
  }

  // Flat ground near a point that fits at least the radius asked for, nearest first.
  flatSites(worldName: string, pos: Point, within: number, minRadius: number) {
    const terrain = this.terrain(worldName)
    return terrain ? flatSitesNear(terrain.lists['flatAreas.sites'] ?? [], pos, { within, minRadius, limit: 12 }) : []
  }

  // The whole terrain, 1 km square by square.
  squares(worldName: string): SquareSummary[] {
    const terrain = this.terrain(worldName)
    return terrain ? summarizeSquares(terrain) : []
  }
}

// The one MapTools for a map library: a terrain read for one part of the app is kept for all of them.
const shared = new WeakMap<MapStore, MapTools>()

export function mapToolsFor(maps: MapStore): MapTools {
  const tools = shared.get(maps) ?? new MapTools(maps)
  shared.set(maps, tools)
  return tools
}
