import type { AreaSummary, FlatSite, Point, Route } from './mapSearch'
import type { Issue } from './rw2/issues'

// The map library as the screens see it: one entry per terrain whose RW_2 map data has been imported. Map data
// belongs to the app, not to a campaign, so every campaign on the same terrain shares it.

export const MAX_MAP_NOTES = 20_000

export interface MapListSummary {
  name: string
  count: number
  // How many entries there are of each kind (road type, building role, ...). Empty when the list has no kinds.
  kinds: Record<string, number>
}

export interface MapSectionSummary {
  name: string
  formatVersion: number
  importedAt: string
  sourceFile: string
  lists: MapListSummary[]
}

export interface MapSummary {
  worldName: string
  // Metres along one edge of the terrain.
  worldSize: number
  // The user's own notes about the terrain.
  notes: string
  updatedAt: string
  sections: MapSectionSummary[]
  // Places the user has named on this map.
  places: MapPlace[]
}

// A spot the user has named on a map (a launch site, a firebase, a river bend), so briefings and the campaign
// engine can refer to it. Places belong to the map and survive a new import of its data.
export const PLACE_KINDS = ['base', 'landing zone', 'village', 'waterway', 'landmark', 'enemy', 'other'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]
export const MAX_PLACE_NAME = 60
export const MAX_PLACE_NOTES = 2000

export interface MapPlace {
  id: number
  name: string
  kind: PlaceKind
  pos: Point
  grid: string
  notes: string
}

export interface NewMapPlace {
  name: string
  kind: PlaceKind
  pos: Point
  notes: string
}

// Checks a place before it is stored. Returns undefined if anything is missing or out of range.
export function cleanPlace(value: unknown, worldSize: number): NewMapPlace | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { name, kind, pos, notes } = value as Record<string, unknown>
  if (typeof name !== 'string' || name.trim() === '' || name.trim().length > MAX_PLACE_NAME) return undefined
  if (!PLACE_KINDS.includes(kind as PlaceKind)) return undefined
  if (!isPosition(pos, worldSize)) return undefined
  if (notes !== undefined && (typeof notes !== 'string' || notes.trim().length > MAX_PLACE_NOTES)) return undefined
  return { name: name.trim(), kind: kind as PlaceKind, pos: [Math.round(pos[0]), Math.round(pos[1])], notes: (notes ?? '').trim() }
}

export function isPosition(value: unknown, worldSize: number): value is Point {
  return Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= worldSize)
}

// How a route may travel. The road types match what RW_2's own patrol, convoy and boat routes use.
export const ROUTE_MODES = {
  foot: { label: 'On foot (trails and tracks)', network: 'roads', kinds: ['TRAIL', 'TRACK', 'HIDE'] },
  vehicle: { label: 'By vehicle (roads and tracks)', network: 'roads', kinds: ['MAIN ROAD', 'ROAD', 'TRACK', 'HIDE'] },
  boat: { label: 'By boat (water at least 5 m wide)', network: 'water', minWidth: 5 }
} as const
export type RouteMode = keyof typeof ROUTE_MODES
export const isRouteMode = (value: unknown): value is RouteMode => typeof value === 'string' && value in ROUTE_MODES

// What the map data says about one point: the answer to "what is here?".
export interface MapProbe {
  pos: Point
  grid: string
  // The 1 km map-sheet square the point is in, and what that square holds.
  square: string
  area: AreaSummary
  flatSites: FlatSite[]
  village?: Nearby
  water?: Nearby & { width: number }
  road?: Nearby
}

export interface Nearby {
  name: string
  pos: Point
  grid: string
  distance: number
  bearing: number
}

export type RouteResult = { ok: true; route: Route } | { ok: false; message: string }

// The terrain's features in the simplest form the map view needs to draw them.
export interface MapLayers {
  worldSize: number
  roads: { kind: string; points: Point[] }[]
  water: { width: number; points: Point[] }[]
  buildings: Point[]
  villages: { pos: Point; name: string; homes: number }[]
  fields: Point[][]
  flatSites: { pos: Point; radius: number }[]
}

export interface MapImportResult {
  status: 'ok' | 'cancelled' | 'error'
  fileName?: string
  issues: Issue[]
  // The map as it stands after the import.
  map?: MapSummary
  // Which sections this import wrote.
  imported?: string[]
}

export type MapResult = { ok: true; map: MapSummary } | { ok: false; message: string }

export function cleanMapNotes(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const notes = value.trim()
  return notes.length <= MAX_MAP_NOTES ? notes : undefined
}
