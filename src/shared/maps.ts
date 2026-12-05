import catalogue from './maps.json'
import countryData from './countries.json'

// Known Arma terrains a campaign's AO can use. worldName must match Arma's `worldName` for that terrain, because
// RW_2 refuses an rw_import.txt whose map differs from the mission's world (it compares ignoring case).
// "verified" means the name has been seen in RW_2's own files; the others are best guesses to confirm in-game with
// `hint worldName`. Any other terrain can be added by world name in the wizard.

export interface MapInfo {
  worldName: string
  label: string
  description: string
  verified: boolean
  // Listed before RW_2 has scanned it: the app ships no Map Index for it yet, so until one is imported the AI cannot
  // plan on it. Taken off once resources/maps holds its index.
  awaitingIndex?: boolean
  // The country the terrain lies in (countries.json), for rules and ideas that hold in one country only.
  country?: string
}

export const MAPS: readonly MapInfo[] = catalogue

// The countries a map can lie in (countries.json).
export const COUNTRIES: readonly { id: string; label: string }[] = countryData.countries
export const countryLabel = (id: string): string => COUNTRIES.find((c) => c.id === id)?.label ?? id

// The country a map lies in, or undefined for a terrain the app does not list (one added by world name).
export function countryOf(worldName: string): string | undefined {
  return MAPS.find((m) => m.worldName.toLowerCase() === worldName.toLowerCase())?.country
}

export const MAX_CAMPAIGN_MAPS = 8

// The characters Arma allows in a world name, which also keeps them safe to store and show.
export function isWorldName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(value)
}

export function mapLabel(worldName: string): string {
  return MAPS.find((m) => m.worldName.toLowerCase() === worldName.toLowerCase())?.label ?? worldName
}

// Trims, drops duplicates (ignoring case, as RW_2 does) and returns undefined if any entry is invalid or the count
// is outside 1..MAX_CAMPAIGN_MAPS.
export function cleanMapList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<string>()
  const maps: string[] = []
  for (const raw of value) {
    const name = typeof raw === 'string' ? raw.trim() : raw
    if (!isWorldName(name)) return undefined
    if (seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    maps.push(name)
  }
  return maps.length >= 1 && maps.length <= MAX_CAMPAIGN_MAPS ? maps : undefined
}
