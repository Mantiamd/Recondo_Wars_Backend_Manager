import { ROUTE_MODES, type MapLayers, type MapProbe, type Nearby, type RouteMode } from '../shared/mapLibrary'
import {
  findRoute,
  flatSitesNear,
  gridOf,
  nearest,
  pointsOf,
  positionOf,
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
