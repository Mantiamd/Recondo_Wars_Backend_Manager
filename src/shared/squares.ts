import type { AfterActionReport } from './afterAction'
import type { BriefingGuidance } from './guidance'
import { normalizeGrid } from './rw2/contract'

// Finding the place is the team's work (the user, 14 December 2026: a reconnaissance game). So the players are told
// where a task, a lead or tasking, or an intel report lies only to its 1 km square, written as a 4-digit grid ("0418":
// east of line 04, north of line 18), and the map pins its note at the square's south-west corner with the square
// drawn. The exact 8-digit grid stays stored for the game master, the planner and every check; only what reaches
// the players is cut to the square. What the players pinpointed themselves stays exact: their own spot reports,
// friendly bases and sensors, their own pins, the sensor readings and enabler reports (the unit's own assets), and
// a task the game confirmed done.

export const SQUARE_METRES = 1000

// The 1 km square of a grid, as the map tools write it ("0512"), or nothing. A square is its own square.
export function squareOf(grid: string | undefined): string | undefined {
  if (grid !== undefined && /^\d{4}$/.test(grid.trim())) return grid.trim()
  const g = grid === undefined ? undefined : normalizeGrid(grid)
  return g ? `${g.slice(0, 2)}${g.slice(4, 6)}` : undefined
}

// A square's corners in map metres.
export function squareBox(square: string): { sw: [number, number]; ne: [number, number] } {
  const sw: [number, number] = [Number(square.slice(0, 2)) * SQUARE_METRES, Number(square.slice(2, 4)) * SQUARE_METRES]
  return { sw, ne: [sw[0] + SQUARE_METRES, sw[1] + SQUARE_METRES] }
}

// A grid as the players are given it: its square, or nothing when it is not a grid.
export const playersGrid = (grid: string | undefined): string => squareOf(grid) ?? ''

// A mortar hunt (the profile's call-out near the base, a counter-mortar) is given a block of 2 x 2 squares instead (the
// user, 14 December 2026): its grid is the area the TOC suspects, worked back from the craters and a few hundred metres
// off the tube, so one square could miss it. The block is the one the grid lies in the middle of: the square it is in
// and the next one towards the nearer edge each way, so the grid is at least 500 m inside the block. Written "0317-0418",
// south-west square to north-east square.
export function blockOf(grid: string | undefined): { text: string; sw: string; ne: string; box: { sw: [number, number]; ne: [number, number] } } | undefined {
  const g = grid === undefined ? undefined : normalizeGrid(grid)
  if (!g) return undefined
  const east = Number(g.slice(0, 4)) * 10 + 5
  const north = Number(g.slice(4)) * 10 + 5
  const west = Math.max(0, Math.floor(east / SQUARE_METRES) - (east % SQUARE_METRES < SQUARE_METRES / 2 ? 1 : 0))
  const south = Math.max(0, Math.floor(north / SQUARE_METRES) - (north % SQUARE_METRES < SQUARE_METRES / 2 ? 1 : 0))
  const two = (n: number) => String(n).padStart(2, '0')
  const sw = `${two(west)}${two(south)}`
  const ne = `${two(west + 1)}${two(south + 1)}`
  return { text: `${sw}-${ne}`, sw, ne, box: { sw: [west * SQUARE_METRES, south * SQUARE_METRES], ne: [(west + 2) * SQUARE_METRES, (south + 2) * SQUARE_METRES] } }
}

// Whether a lead, tasking or call-out is a mortar hunt, given its 2 x 2 block.
export const isMortarHunt = (item: { callOut?: unknown; missionType: string }, guidance: Pick<BriefingGuidance, 'callOut'>): boolean =>
  Boolean(item.callOut) && guidance.callOut?.nearBase === true && item.missionType === guidance.callOut.missionType

// A lead, tasking or call-out's place as the players are given it: its square, or a mortar hunt's block.
export const itemGrid = (item: { grid?: string; callOut?: unknown; missionType: string }, guidance: Pick<BriefingGuidance, 'callOut'>): string =>
  isMortarHunt(item, guidance) ? (blockOf(item.grid)?.text ?? '') : playersGrid(item.grid)

// A place given to the players, in words: "grid square 0418", "grid squares 0317 to 0418", or an exact grid spaced.
export function gridWords(grid: string): string {
  if (/^\d{4}$/.test(grid)) return `grid square ${grid}`
  const block = /^(\d{4})-(\d{4})$/.exec(grid)
  if (block) return `grid squares ${block[1]} to ${block[2]}`
  return `grid ${spacedGrid(grid)}`
}

// Whether an intel report's grid is the unit's own and stays exact: a sensor reading, or an enabler's report (a
// person supporting the team, written on After Action).
export const reportIsOwn = (source: string, enablers: readonly string[]): boolean => source === 'sensor' || enablers.includes(source)

// An exact grid in words (an AI-written summary or report body) cut to its square: "0452 1873" or "04521873" anywhere,
// and a 6-digit "grid 045 187" after the word grid. Other numbers are left alone.
export function blurGrids(text: string): string {
  return text
    .replace(/\b(\d{4}) ?(\d{4})\b/g, (_, e: string, n: string) => `${e.slice(0, 2)}${n.slice(0, 2)}`)
    .replace(/\b(grid|gr)(\.?\s+(?:ref(?:erence)?\.?\s+)?)(\d{3}) ?(\d{3})\b/gi, (_, word: string, gap: string, e: string, n: string) => `${word}${gap}${e.slice(0, 2)}${n.slice(0, 2)}`)
}

// The after action report as the players are given it: a task the game confirmed done keeps its exact grid (the team
// was there); any other is given as its square.
export function squaredReport(report: AfterActionReport): AfterActionReport {
  return { ...report, tasks: report.tasks.map((t) => (t.outcome === 'done' || !t.grid || /^\d{4}(-\d{4})?$/.test(t.grid) ? t : { ...t, grid: playersGrid(t.grid) })) }
}

// A grid for display: "0452 1873" for an exact one, a square as it is.
export const spacedGrid = (grid: string): string => (/^\d{8}$/.test(grid) ? `${grid.slice(0, 4)} ${grid.slice(4)}` : grid)
