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
// person supporting the team, written on Home's Debrief).
export const reportIsOwn = (source: string, enablers: readonly string[]): boolean => source === 'sensor' || enablers.includes(source)

// An exact grid in words (an AI-written summary or report body) cut to its square, however it is written: "0452 1873",
// "04521873", "0452-1873", "0452, 1873", "XS 0452 1873", ten digits, six digits ("grid 045187", "at 045 187"), or an
// easting and a northing by name. Other numbers are left alone, and so are squares, a block of squares, times and years
// written as a pair ("0317-0418", "0600-0800", "1965-1966"). When it could be either, it is cut: a wrong square misleads,
// an exact grid gives the place away.
export function blurGrids(text: string): string {
  const named = text
    .replace(/\b(easting)s?\W{0,3}(\d{2})\d{1,3}\W+(?:and\W+)?northings?\W{0,3}(\d{2})\d{1,3}(?!\d)/gi, (_, _word: string, e: string, n: string) => `${e}${n}`)
    .replace(/\bE\s?(\d{2})\d{2,3}\W{0,3}N\s?(\d{2})\d{2,3}(?!\d)/g, '$1$2')
    .replace(/(?<!\d)(\d{2})\d{2,3}\s?E\W{1,3}(\d{2})\d{2,3}\s?N\b/g, '$1$2')
  // Two numbers of the same length side by side: a grid, unless what stands around them says otherwise.
  const join = String.raw`([ \t\u00a0]{0,3}|[ \t\u00a0]*[-–—/,][ \t\u00a0]*|[.:])`
  const pair = new RegExp(String.raw`(?<!\d)(?:(\d{5})${join}(\d{5})|(\d{4})${join}(\d{4})|(\d{3})${join}(\d{3}))(?!\d)`, 'g')
  let out = ''
  let at = 0
  for (let m = pair.exec(named); m; m = pair.exec(named)) {
    const [e, between, n] = m[1] !== undefined ? [m[1], m[2]!, m[3]!] : m[4] !== undefined ? [m[4], m[5]!, m[6]!] : [m[7]!, m[8]!, m[9]!]
    if (!isGridPair(e, between, n, named.slice(Math.max(0, m.index - 80), m.index), named.slice(pair.lastIndex, pair.lastIndex + 20))) {
      // The second number may yet be the first half of a grid.
      pair.lastIndex = m.index + e.length
      continue
    }
    out += `${named.slice(at, m.index)}${e.slice(0, 2)}${n.slice(0, 2)}`
    at = pair.lastIndex
  }
  return out + named.slice(at)
}

const GRID_WORD = /\b(?:grids?|gr|coord\w*|mgrs)[\s.:(]*(?:ref\w*[\s.:(]*)?$/i
// The letters of a full military grid just before the numbers: "XS", "48P XS".
const GRID_LETTERS = /(?:^|[^A-Za-z])[A-Z]{2} ?$/
const PLACE_WORD = /\b(?:at|near|vic|vicinity|around)[.\s]*$/i
const SQUARES_WORD = /\bsquares\W+(?:\d{4}\W+(?:(?:and|to)\W+)?)*$/i
const YEAR_WORD = /\b(?:in|by|since|until|of|during|early|mid|late|spring|summer|autumn|fall|winter|jan\w*|feb\w*|mar\w*|apr\w*|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)[\s-]*$/i
const HOURS_AFTER = /^ ?(?:hours|hrs?|[HhLZ]|local)\b/
const COUNTED_AFTER = /^[ -]?(?:mm|cm|m|km|metres|meters|metre|meter|kilometres|kilometers|feet|ft|yards|men|people|persons|personnel|troops|soldiers|enemy|rounds|rds|kilos|kg|lbs?|pounds|tons|minutes|mins?|days|piast\w*)\b/i

// Whether two numbers of the same length (3 to 5 digits) are an exact grid.
function isGridPair(e: string, between: string, n: string, before: string, after: string): boolean {
  const joined = between.trim() !== ''
  const said = GRID_WORD.test(before) || GRID_LETTERS.test(before)
  if (e.length === 5) return !(joined && !said && e.endsWith('000') && n.endsWith('000'))
  if (e.length === 3) {
    if (said) return true
    if (COUNTED_AFTER.test(after)) return false
    if (joined) return PLACE_WORD.test(before)
    // Six digits together are a grid only where a place is meant: a date and time ends in its zone's letter.
    if (between === '') return PLACE_WORD.test(before) && !/^[A-Za-z]/.test(after)
    // "1 250 000", "250 000": one number, not two.
    return n !== '000' && !/\d[ ,]$/.test(before) && !/^[ ,]\d{3}(?!\d)/.test(after)
  }
  const [e1, e2, n1, n2] = [e.slice(0, 2), e.slice(2), n.slice(0, 2), n.slice(2)].map(Number) as [number, number, number, number]
  // Two squares, or the corners of a block: read as squares they lie side by side.
  const squares = e2 < 40 && n2 < 40
  if (squares && SQUARES_WORD.test(before)) return false
  if (!joined) return true
  if (squares && Math.abs(e1 - n1) <= 2 && Math.abs(e2 - n2) <= 2) return false
  if (said) return true
  const time = (h: number, m: number) => h < 25 && m < 60
  if (time(e1, e2) && time(n1, n2) && (HOURS_AFTER.test(after) || (e2 % 15 === 0 && n2 % 15 === 0))) return false
  const [a, b] = [Number(e), Number(n)]
  const year = (y: number) => y >= 1940 && y < 1980
  if (year(a) && year(b) && b >= a) return false
  // "In February 1966, 1200 men": the year, then another number.
  return !(year(a) && between.includes(',') && YEAR_WORD.test(before))
}

// The after action report as the players are given it: a task the game confirmed done keeps its exact grid (the team
// was there); any other is given as its square.
export function squaredReport(report: AfterActionReport): AfterActionReport {
  return { ...report, tasks: report.tasks.map((t) => (t.outcome === 'done' || !t.grid || /^\d{4}(-\d{4})?$/.test(t.grid) ? t : { ...t, grid: playersGrid(t.grid) })) }
}

// A grid for display: "0452 1873" for an exact one, a square as it is.
export const spacedGrid = (grid: string): string => (/^\d{8}$/.test(grid) ? `${grid.slice(0, 4)} ${grid.slice(4)}` : grid)
