import type { MapPlace, PlaceKind } from './mapLibrary'
import { gridOf, type Point } from './mapSearch'
import data from './terrainNames.json'

// Places the terrain itself names (terrainNames.json), beyond the villages in RW_2's Map Index. They ship with the
// app and are never stored in a map's file, so they cannot be removed or edited, and a place the user names is
// never mistaken for one of them.

export interface TerrainPlace {
  name: string
  kind: PlaceKind
  pos: Point
  grid: string
  // Metres across, roughly: these are areas more often than points.
  across: number
  // The ground only, fit for the players to read.
  notes: string
}

type Entry = Omit<TerrainPlace, 'grid'>
const MAPS = data.maps as unknown as Record<string, Entry[]>

export function terrainPlaces(worldName: string): TerrainPlace[] {
  return (MAPS[worldName] ?? []).map((p) => ({ ...p, grid: gridOf(p.pos) }))
}

// A named place as an AI job is given it.
export interface PlaceForAi {
  name: string
  kind: string
  grid: string
  // Only on the terrain's own places; the user's notes are never handed over.
  notes?: string
  metresAcross?: number
}

// The named places of one map for an AI job: the terrain's own first, then the user's. For a request the players'
// side reads (the order), a place the user marked as the enemy's is left out.
export function placesForAi(worldName: string, userPlaces: readonly MapPlace[], view: { forPlayers?: boolean } = {}): PlaceForAi[] {
  const terrain = terrainPlaces(worldName).map((p) => ({ name: p.name, kind: p.kind, grid: p.grid, notes: p.notes, metresAcross: p.across }))
  const mine = userPlaces
    .filter((p) => !(view.forPlayers && p.kind === 'enemy'))
    .map((p) => ({ name: p.name, kind: p.kind, grid: p.grid }))
  return [...terrain, ...mine]
}
