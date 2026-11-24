// A spot report sent from a team board (docs/PLAYER_ACCESS_PROPOSAL.md section 6.1): the S-2 Shop's SALUTE form
// on the players' web page. The page checks it with cleanSpot before sending; the app checks it again on intake,
// since anyone could post to the inbox. It becomes a belief of the players' side, as a spot report typed into the
// S-2 Shop does.
//
// This file is part of the players' page, published in the clear, so it imports nothing.

export const SPOT_FIELDS = [
  { key: 'size', letter: 'S', label: 'Size', hint: 'how many' },
  { key: 'activity', letter: 'A', label: 'Activity', hint: 'what they were doing' },
  { key: 'location', letter: 'L', label: 'Location', hint: 'grid, or where' },
  { key: 'unit', letter: 'U', label: 'Unit', hint: 'uniform, insignia, who they are' },
  { key: 'time', letter: 'T', label: 'Time', hint: 'when seen' },
  { key: 'equipment', letter: 'E', label: 'Equipment', hint: 'weapons and gear' }
] as const

export type SpotKey = (typeof SPOT_FIELDS)[number]['key']

export interface SpotReport {
  size: string
  activity: string
  location: string
  unit: string
  time: string
  equipment: string
  // An 8-digit grid, when one is given: the report is then pinned on the Operations Map.
  grid: string
  // The map the grid is on, when the campaign has more than one.
  map: string
}

export const SPOT_LIMIT = 300

// The grid in a location, as 8 digits: "0452 0873", "04520873", "GR 0452-0873".
export function gridIn(text: string): string {
  const digits = text.match(/\b(\d{4})[\s-]*(\d{4})\b/)
  return digits ? `${digits[1]}${digits[2]}` : ''
}

export function cleanSpot(value: unknown, maps: string[]): { value: SpotReport } | { problem: string } {
  if (typeof value !== 'object' || value === null) return { problem: 'That is not a spot report.' }
  const v = value as Record<string, unknown>
  const out: Record<string, string> = {}
  for (const { key, label } of SPOT_FIELDS) {
    const text = typeof v[key] === 'string' ? (v[key] as string).trim() : ''
    if (text.length > SPOT_LIMIT) return { problem: `${label} is too long (${SPOT_LIMIT} characters at most).` }
    out[key] = text
  }
  if (!out.activity && !out.size && !out.equipment) return { problem: 'Say at least what you saw: size, activity or equipment.' }
  const grid = typeof v.grid === 'string' && /^\d{8}$/.test(v.grid) ? v.grid : gridIn(out.location ?? '')
  const map = typeof v.map === 'string' ? maps.find((m) => m.toLowerCase() === (v.map as string).toLowerCase()) : undefined
  return { value: { ...(out as Record<SpotKey, string>), grid, map: map ?? (maps.length === 1 ? maps[0]! : '') } }
}

// The report in SALUTE order, leaving out what was not given.
export const spotText = (report: SpotReport): string =>
  SPOT_FIELDS.filter(({ key }) => report[key] !== '')
    .map(({ letter, key }) => `${letter}: ${report[key]}.`.replace(/\.\.$/, '.'))
    .join(' ')
