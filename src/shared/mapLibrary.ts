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
