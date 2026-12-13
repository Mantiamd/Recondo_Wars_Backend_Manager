// What a player may put on the Operations Map from the team board (docs/PLAYER_ACCESS_PROPOSAL.md section 6.1,
// kind 2): a pinned note, grease pencil lines, or a string from pin to pin. The players' page builds one of these and
// signs it; the app checks it with the TOC Map's own rules (cleanNewNote, cleanStrokes, cleanString in tocMap.ts) and
// stores it as a map_note, map_stroke or map_string. Points are in map metres, as the TOC Map keeps them.
//
// It imports nothing, because the players' page imports it and is published in the clear. The values below mirror
// the TOC Map's own (OWN_PAPERS, PENS, LIMITS); tests/mapMark.test.ts checks that they agree.

export type MarkPoint = [number, number]

export type MapMark =
  // A note, or with `symbol` a military map symbol (its title then the label written beside it).
  | { op: 'pin'; map: string; pos: MarkPoint; paper: string; title: string; body: string; symbol?: MarkSymbol }
  // Each line keeps the pencil it was drawn with. (The first pages sent one `pen` for all their `lines`; the app still
  // takes that form from a page left open.)
  | { op: 'lines'; map: string; sheet: string; strokes: { pen: string; points: MarkPoint[] }[] }
  | { op: 'string'; map: string; points: MarkPoint[] }
  // Takes a player's note, line or string down: by its id on the board, or, for one still live on the site, by the
  // inbox key it came in under (and which of a message's lines). Never one of the TOC's.
  | { op: 'erase'; what: ErasedKind; id?: number; live?: string; index?: number }

export type ErasedKind = 'pin' | 'line' | 'string'

// A mark as the inbox shows it live (the Worker's GET /live), before the Game Master's app has taken it in and
// published it: `key` is its place in the inbox, `name` whose code sent it, `team` the board it was sent from.
// `settled` is the version of the site it went out in (or was refused by): a page holding that version or newer
// shows it from the board instead, or not at all.
export interface LiveMark {
  key: string
  team: number
  name: string
  sentAt: string
  mark: MapMark
  settled?: number
}

export const MARK_PAPERS = ['pink', 'lilac', 'white'] as const

// --- Map symbols -----------------------------------------------------------------------------------------------------
// A symbol is a pinned note drawn as a military map symbol, after APP-6: a frame for whose it is (friendly a
// rectangle, enemy a diamond, neutral a square, unknown a quatrefoil), the kind of unit inside it, and a fill colour
// that starts as the frame's own and may be changed. The lists are fixed: the Worker keeps a copy (worker/index.js
// SYMBOL_*), checked by tests/mapMark.test.ts.
export const MARK_FRAMES = ['friendly', 'enemy', 'neutral', 'unknown'] as const
export type MarkFrame = (typeof MARK_FRAMES)[number]
export const MARK_UNITS = ['none', 'infantry', 'armor', 'recon', 'airAssault', 'hq', 'commandPost', 'artillery', 'mortar', 'airDefense', 'antiTank', 'sensor', 'sbf', 'mark', 'query'] as const
export type MarkUnit = (typeof MARK_UNITS)[number]
export const MARK_COLOURS = ['blue', 'red', 'green', 'yellow', 'purple', 'white'] as const
export type MarkColour = (typeof MARK_COLOURS)[number]

export interface MarkSymbol {
  frame: MarkFrame
  unit: MarkUnit
  colour: MarkColour
}

export const FRAME_LABELS: Record<MarkFrame, string> = { friendly: 'Friendly', enemy: 'Enemy', neutral: 'Neutral', unknown: 'Unknown' }
export const UNIT_LABELS: Record<MarkUnit, string> = {
  none: 'No type',
  infantry: 'Infantry',
  armor: 'Armor',
  recon: 'Recon',
  airAssault: 'Air assault',
  hq: 'Headquarters',
  commandPost: 'Command post',
  artillery: 'Artillery',
  mortar: 'Mortars',
  airDefense: 'Air defense',
  antiTank: 'Anti-tank',
  sensor: 'Radar / sensor',
  sbf: 'Support by fire',
  mark: 'X',
  query: 'Question mark'
}
// Marks drawn on their own, with no frame (the user, 13 December 2026): the support-by-fire graphic, a bold X and a
// question mark. Whose it is does not show; the colour is their ink.
export const FREE_UNITS: readonly MarkUnit[] = ['sbf', 'mark', 'query']
export const isFreeMark = (s: Pick<MarkSymbol, 'unit'>): boolean => FREE_UNITS.includes(s.unit)
// The frame's own fill, as the standard has it.
export const FRAME_COLOURS: Record<MarkFrame, MarkColour> = { friendly: 'blue', enemy: 'red', neutral: 'green', unknown: 'yellow' }
// The fills, light as on a printed overlay so the map shows through the label beside it.
export const SYMBOL_FILLS: Record<MarkColour, string> = { blue: '#80e0ff', red: '#ff8080', green: '#aaffaa', yellow: '#ffff80', purple: '#e0a8ff', white: '#ffffff' }
// The ink of a free-standing mark, dark enough to read on the map sheet.
export const SYMBOL_INKS: Record<MarkColour, string> = { blue: '#1b3f9c', red: '#c3201c', green: '#1f6b2e', yellow: '#d4a017', purple: '#6b2fa0', white: '#ffffff' }

// What a symbol says in words: "Enemy infantry", or "Enemy" for a frame with no type.
export const symbolLabel = (s: MarkSymbol): string => (isFreeMark(s) ? UNIT_LABELS[s.unit] : s.unit === 'none' ? FRAME_LABELS[s.frame] : `${FRAME_LABELS[s.frame]} ${UNIT_LABELS[s.unit].toLowerCase()}`)

// A symbol as sent or stored, or undefined when it is not one. A colour not on the list falls back to the frame's.
export function cleanSymbol(value: unknown): MarkSymbol | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  const frame = MARK_FRAMES.find((f) => f === v.frame)
  const unit = MARK_UNITS.find((u) => u === v.unit)
  if (!frame || !unit) return undefined
  return { frame, unit, colour: MARK_COLOURS.find((c) => c === v.colour) ?? FRAME_COLOURS[frame] }
}
export const MARK_PENS = ['black', 'red', 'blue', 'green'] as const
export const MARK_LIMITS = { title: 60, body: 2000, strokePoints: 1500, strokesAtOnce: 200, stringPins: 30 } as const

// What a line or string on the map says of who made it (its `author`), shown when the pointer rests on it, on the
// board and on the in-app map alike.
export const madeBy = (verb: 'Drawn' | 'Run', author: string): string => (author ? `${verb} by ${author}` : `${verb} by: not recorded`)

// A string's length in metres, pin to pin.
export const markLength = (points: readonly MarkPoint[]): number =>
  points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i]![0], y - points[i]![1]), 0)

// Drops points closer than `gap` metres to the last one kept, so a line drawn by hand stays small enough to send.
export function thinLine(points: readonly MarkPoint[], gap: number): MarkPoint[] {
  const kept: MarkPoint[] = []
  for (const p of points) {
    const last = kept[kept.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= gap) kept.push([Math.round(p[0]), Math.round(p[1])])
  }
  const end = points[points.length - 1]
  const last = kept[kept.length - 1]
  // The line still ends where it was drawn to.
  if (end && last && (last[0] !== Math.round(end[0]) || last[1] !== Math.round(end[1]))) kept.push([Math.round(end[0]), Math.round(end[1])])
  return kept
}
