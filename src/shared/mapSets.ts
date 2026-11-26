import catalogue from './mapSets.json'

// Map sets: terrains that join edge to edge into one stretch of country (Mo Cay: six maps, three wide and two high).
// Each terrain stays its own map in Arma and in the app; the set only says where each lies beside the others, so
// the campaign's world, the AI and the stitched map can treat them as one. Kept as data in mapSets.json.
//
// This file imports nothing but its data, so the players' page may use it (tests/webBundle.test.ts).
//
// A tile's column runs west to east from 0 and its row south to north from 0, the way map metres run. Every tile of
// a set is taken to be the same size, so a map's corner in the set is its column and row times the map's size.

export type Point = [number, number]
export type Side = 'north' | 'east' | 'south' | 'west'

export interface MapTile {
  map: string
  column: number
  row: number
}

export interface MapSet {
  id: string
  label: string
  description: string
  columns: number
  rows: number
  // Each tile's size in metres, as the terrain's author gives it: used for a map of the set until the map's own
  // index says its size.
  tileMetres: number
  tiles: MapTile[]
}

export const MAP_SETS: readonly MapSet[] = catalogue

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function mapSet(id: string): MapSet | undefined {
  return MAP_SETS.find((s) => s.id === id)
}

// The set a map belongs to, and its place in it.
export function setOf(map: string): MapSet | undefined {
  return MAP_SETS.find((s) => s.tiles.some((t) => same(t.map, map)))
}
export function tileOf(map: string): (MapTile & { set: MapSet }) | undefined {
  const set = setOf(map)
  const tile = set?.tiles.find((t) => same(t.map, map))
  return set && tile ? { ...tile, set } : undefined
}

// A map's size in metres when no Map Index has given it: its set's tile size, or undefined for a map of no set.
export function knownSize(map: string): number | undefined {
  return setOf(map)?.tileMetres
}

// Whether two maps join: the same map, or tiles of one set.
export function joined(a: string, b: string): boolean {
  if (same(a, b)) return true
  const set = setOf(a)
  return set !== undefined && set === setOf(b)
}

// The maps that share an edge with this one, and on which side of it each lies.
export function neighboursOf(map: string): { map: string; side: Side }[] {
  const tile = tileOf(map)
  if (!tile) return []
  const at = (dc: number, dr: number) => tile.set.tiles.find((t) => t.column === tile.column + dc && t.row === tile.row + dr)
  const sides: [Side, MapTile | undefined][] = [
    ['north', at(0, 1)],
    ['east', at(1, 0)],
    ['south', at(0, -1)],
    ['west', at(-1, 0)]
  ]
  return sides.filter((s): s is [Side, MapTile] => s[1] !== undefined).map(([side, t]) => ({ map: t.map, side }))
}

// The sets of which a campaign has at least two maps, with those maps in the campaign's own spelling.
export function setsIn(maps: readonly string[]): { set: MapSet; maps: string[] }[] {
  return MAP_SETS.map((set) => ({ set, maps: maps.filter((m) => set.tiles.some((t) => same(t.map, m))) })).filter((s) => s.maps.length >= 2)
}

// Where a map's south-west corner lies in its set, in metres from the set's south-west corner.
export function tileOffset(map: string, size: number): Point {
  const tile = tileOf(map)
  return tile ? [tile.column * size, tile.row * size] : [0, 0]
}

// A point on one map in the set's metres, and back: the map a point of the set lies on, and the point on it.
export function toSet(map: string, pos: Point, size: number): Point {
  const [x, y] = tileOffset(map, size)
  return [pos[0] + x, pos[1] + y]
}
export function fromSet(set: MapSet, pos: Point, size: number): { map: string; pos: Point } | undefined {
  const column = Math.min(set.columns - 1, Math.floor(pos[0] / size))
  const row = Math.min(set.rows - 1, Math.floor(pos[1] / size))
  const tile = set.tiles.find((t) => t.column === column && t.row === row)
  if (!tile || pos[0] < 0 || pos[1] < 0 || pos[0] > set.columns * size || pos[1] > set.rows * size) return undefined
  return { map: tile.map, pos: [pos[0] - column * size, pos[1] - row * size] }
}

// How far a line or string kept on this map may run, in the map's own metres: the map itself, or, for a map of a
// set, the whole set (a line drawn across an edge is kept on the map it starts on, running on past its edge).
export function reachOf(map: string, size: number): { minX: number; minY: number; maxX: number; maxY: number } {
  const tile = tileOf(map)
  if (!tile) return { minX: 0, minY: 0, maxX: size, maxY: size }
  return { minX: 0 - tile.column * size, minY: 0 - tile.row * size, maxX: (tile.set.columns - tile.column) * size, maxY: (tile.set.rows - tile.row) * size }
}

// The side of a map a point lies off, and how far, for a point given in that map's metres; undefined inside it.
export function beyondEdge(pos: Point, size: number): { side: Side; metres: number } | undefined {
  const [x, y] = pos
  const off: [Side, number][] = [
    ['north', y - size],
    ['east', x - size],
    ['south', -y],
    ['west', -x]
  ]
  const worst = off.reduce((a, b) => (b[1] > a[1] ? b : a))
  return worst[1] > 0 ? { side: worst[0], metres: worst[1] } : undefined
}
