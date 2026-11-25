import { roadsideWrecks, WRECKS, type How, type Loss, type RoadsideWreck, type WreckStage } from '../shared/aftermath'
import { ROUTE_MODES, type MapLayers, type MapProbe, type Nearby, type RouteMode } from '../shared/mapLibrary'
import {
  distanceTo,
  findRoute,
  fieldsNear,
  flatSitesNear,
  type FieldRow,
  gridOf,
  nearest,
  offRoadSpot,
  nearestClearSpot,
  nearestFlatClearSpot,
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
import type { MapFeature } from '../shared/rw2/mapIndex'
import type { MapStore } from './storage/mapStore'

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const round = (points: Point[]): Point[] => points.map(([x, y]) => [Math.round(x), Math.round(y)])

// Answers questions about a terrain from the map library: what is at a point, how to get from one point to
// another, what the whole map holds. The Map Library screen uses it now; the campaign engine's map tools will
// call the same methods. A terrain is read from its file once and kept until its data is imported again.
export class MapTools {
  private readonly loaded = new Map<string, { stamp: string; terrain: Terrain }>()

  constructor(private readonly maps: MapStore) {}

  terrain(worldName: string): Terrain | undefined {
    const map = this.maps.get(worldName)
    if (!map) return undefined
    const key = worldName.toLowerCase()
    const stamp = map.sections.map((s) => `${s.name}@${s.importedAt}`).join()
    const cached = this.loaded.get(key)
    if (cached?.stamp === stamp) return cached.terrain
    const terrain = this.maps.terrain(worldName)
    if (terrain) this.loaded.set(key, { stamp, terrain })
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
    const { roads, water, buildings } = this.around(terrain, pos, 500 + metres + radius + 200)
    const apart = siteClearOf(roads, water, radius, gap)
    const clear = (q: Point) => apart(q) && buildings.every((b) => Math.hypot(b[0] - q[0], b[1] - q[1]) >= radius + 3)
    return offRoadSpot(roads, pos, metres, { clear })
  }

  // The nearest spot to a point where a site of this radius has its edge `gap` metres from every road, trail and
  // waterway, and no building in its cleared ground (the mod never clears buildings). A flat site from the Map Index
  // comes first, because RW_2 measured it on dry ground and the water list misses ponds and shallow or narrow water
  // (the mod skips an objective whose grid is on water); any clear grid square only when no flat site in reach is.
  clearSpot(worldName: string, pos: Point, radius: number, gap: number): ClearSpot | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    const maxMove = 300
    const { roads, water, buildings } = this.around(terrain, pos, maxMove + radius + gap + 200)
    const apart = siteClearOf(roads, water, radius, gap)
    const clear = (q: Point) => apart(q) && buildings.every((b) => Math.hypot(b[0] - q[0], b[1] - q[1]) >= radius + 3)
    return nearestFlatClearSpot(terrain.lists['flatAreas.sites'] ?? [], pos, clear, { maxMove }) ?? nearestClearSpot(pos, clear, { maxMove })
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

  // A chain of stops RW_2 drives between on the roads (a Convoy), checked and moved onto one connected stretch of
  // road the way RW_2 plans it (roadChain in mapSearch.ts). Undefined when the terrain is not in the library.
  roadChain(worldName: string, from: Point | 'edge', anchor: Point, stops: Point[], to: Point | 'edge', options: Omit<RoadChainOptions, 'worldSize'>): RoadChain | string | undefined {
    const terrain = this.terrain(worldName)
    if (!terrain) return undefined
    return roadChain(terrain.lists['roads.lines'] ?? [], from, anchor, stops, to, { ...options, worldSize: terrain.worldSize })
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
