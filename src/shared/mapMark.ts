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
  | ({ op: 'pin'; map: string; pos: MarkPoint; paper: string; title: string; body: string; symbol?: MarkSymbol } & Stamp)
  // Each line keeps the pencil it was drawn with. (The first pages sent one `pen` for all their `lines`; the app still
  // takes that form from a page left open.)
  | ({ op: 'lines'; map: string; sheet: string; strokes: { pen: string; points: MarkPoint[] }[] } & Stamp)
  | ({ op: 'string'; map: string; points: MarkPoint[] } & Stamp)
  // Takes a player's note, line or string down: by its id on the board, or, for one still live on the site, by the
  // inbox key it came in under (and which of a message's lines). Never one of the TOC's. A reply or a link is taken
  // down by its id or, while live, its inbox key.
  | { op: 'erase'; what: ErasedKind; id?: number; live?: string; index?: number }
  // The detail of a player's own note, line or string, written by whoever placed it (`to` names the mark, MarkRef).
  | { op: 'detail'; to: string; text: string }
  // A reply under any mark on the map, the app's own notes too.
  | ({ op: 'reply'; to: string; text: string } & Stamp)
  // Two marks tied together, shown on each.
  | { op: 'link'; a: string; b: string }

// What every new mark carries: the element its sender is with (Ground, Air or Boat, chosen on the page, never taken
// from Task Organization: people change places right before a mission), and the game time on the board it was sent
// from, which gives its campaign day. Both are optional, for a page left open from before.
export interface Stamp {
  element?: string
  gameTime?: string
}

export type ErasedKind = 'pin' | 'line' | 'string' | 'reply' | 'link'

// A mark named in a reply, a link or a detail: its key on the board ("pin:3", "line:12", "string:4", "report:5",
// "task:7:obj_1"...) or, for one still live, "live:<inbox key>:<index>", which the app turns into the stored mark's key
// when it takes the message in.
export const MARK_REF_MOST = 200
export const isMarkRef = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MARK_REF_MOST && /^[a-z]+:[^\s]+$/.test(v)
// A live ref split into its inbox key and index (the inbox key holds colons of its own).
export function parseLiveRef(ref: string): { key: string; index: number } | undefined {
  if (!ref.startsWith('live:')) return undefined
  const cut = ref.lastIndexOf(':')
  const index = Number(ref.slice(cut + 1))
  return cut > 5 && Number.isInteger(index) && index >= 0 ? { key: ref.slice(5, cut), index } : undefined
}

// --- Who placed it and when ----------------------------------------------------------------------------------------
// The element a player is with, chosen on the page (the user, 13 December 2026). The Worker keeps a copy (ELEMENTS).
export const MARK_ELEMENTS = ['ground', 'air', 'boat'] as const
export type MarkElement = (typeof MARK_ELEMENTS)[number]
export const ELEMENT_LABELS: Record<MarkElement, string> = { ground: 'Ground', air: 'Air', boat: 'Boat' }
export const cleanElement = (v: unknown): MarkElement | undefined => MARK_ELEMENTS.find((e) => e === v)
// The push pin's colour for each element, and the TOC's own.
export const ELEMENT_PINS: Record<MarkElement | 'toc', string> = { ground: '#3f7d3a', air: '#5aa9e6', boat: '#1d3f8f', toc: '#b3261e' }

const GAME_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
export const isMarkTime = (v: unknown): v is string => typeof v === 'string' && GAME_TIME.test(v)
const MONTH_CAPS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const dayNumber = (time: string) => Date.UTC(Number(time.slice(0, 4)), Number(time.slice(5, 7)) - 1, Number(time.slice(8, 10))) / 86_400_000
// The campaign day of a game time, counted from the campaign's first day (`dayOne`, a game time on it): day 1 is that
// date. The label is "Day 5 (18 FEB 1966)" (the user's choice of 13 December 2026).
export function campaignDay(gameTime: string | undefined, dayOne: string | undefined): { day: number; label: string; date: string } | undefined {
  if (!isMarkTime(gameTime) || !isMarkTime(dayOne)) return undefined
  const day = Math.max(1, Math.round(dayNumber(gameTime) - dayNumber(dayOne)) + 1)
  const date = `${Number(gameTime.slice(8, 10))} ${MONTH_CAPS[Number(gameTime.slice(5, 7)) - 1]} ${gameTime.slice(0, 4)}`
  return { day, label: `Day ${day} (${date})`, date }
}
// The clock time of a game time: "1420".
export const clockOf = (gameTime: string | undefined): string => (isMarkTime(gameTime) ? `${gameTime.slice(11, 13)}${gameTime.slice(14, 16)}` : '')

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

// The papers a player may choose. Yellow (orders: tasks, the area of operations, leads and taskings, friendly bases and
// the TOC's own notes) and pink (intel and spot reports) are the app's alone (the user, 13 December 2026).
export const MARK_PAPERS = ['lilac', 'white', 'blue', 'green', 'orange', 'tan'] as const

// --- Map symbols -----------------------------------------------------------------------------------------------------
// A symbol is a pinned note drawn as a military map symbol, after APP-6: a frame for whose it is (friendly a
// rectangle, enemy a diamond, neutral a square, unknown a quatrefoil), the kind of unit inside it, and a fill colour
// that starts as the frame's own and may be changed. Some units and every action are drawn with no frame, in the
// colour's ink (below). The lists are fixed: the Worker keeps a copy (worker/index.js SYMBOL_*), checked by
// tests/mapMark.test.ts.
export const MARK_FRAMES = ['friendly', 'enemy', 'neutral', 'unknown'] as const
export type MarkFrame = (typeof MARK_FRAMES)[number]
export const MARK_UNITS = ['none', 'infantry', 'armor', 'recon', 'airAssault', 'hq', 'commandPost', 'artillery', 'mortar', 'weapons', 'airDefense', 'manpad', 'antiTank', 'sensor', 'cache', 'sbf', 'withdraw', 'ambush', 'sector', 'lz', 'rv', 'op', 'mark', 'query'] as const
export type MarkUnit = (typeof MARK_UNITS)[number]
export const MARK_COLOURS = ['blue', 'red', 'green', 'yellow', 'purple', 'white'] as const
export type MarkColour = (typeof MARK_COLOURS)[number]

export interface MarkSymbol {
  frame: MarkFrame
  unit: MarkUnit
  colour: MarkColour
  // The bearing a mark that turns points on, in whole degrees (TURNING). Left out, it points as it was drawn.
  facing?: number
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
  weapons: 'Weapons team',
  airDefense: 'Air defense',
  manpad: 'MANPAD',
  antiTank: 'Anti-tank',
  sensor: 'Radar / sensor',
  cache: 'Cache',
  sbf: 'Support by fire',
  withdraw: 'Withdraw',
  ambush: 'Ambush',
  sector: 'Sector',
  lz: 'Landing zone',
  rv: 'Rendezvous',
  op: 'Observation post',
  mark: 'X',
  query: 'Question mark'
}
// Actions and points (the user, 13 and 30 December 2026): what is done or found at a place, not a unit. Whose it is is
// not asked; the colour is their ink.
export const ACTION_UNITS = ['sbf', 'withdraw', 'ambush', 'sector', 'lz', 'rv', 'op', 'mark', 'query'] as const satisfies readonly MarkUnit[]
export type ActionUnit = (typeof ACTION_UNITS)[number]
export const isAction = (s: Pick<MarkSymbol, 'unit'>): boolean => (ACTION_UNITS as readonly MarkUnit[]).includes(s.unit)
// Units drawn with no frame (the user, 30 December 2026). Whose they are is still asked, and shows as the ink's colour
// and in the words ("Enemy mortars").
export const BARE_UNITS = ['armor', 'hq', 'mortar', 'weapons', 'airDefense', 'manpad', 'cache'] as const satisfies readonly MarkUnit[]
export type BareUnit = (typeof BARE_UNITS)[number]
export type FramedUnit = Exclude<MarkUnit, ActionUnit | BareUnit>
export const hasFrame = (unit: MarkUnit): unit is FramedUnit => !isAction({ unit }) && !(BARE_UNITS as readonly MarkUnit[]).includes(unit)
// The two groups a symbol is picked from.
export const UNIT_GROUPS: readonly { label: string; units: readonly MarkUnit[] }[] = [
  { label: 'Units', units: MARK_UNITS.filter((unit) => !isAction({ unit })) },
  { label: 'Actions and points', units: ACTION_UNITS }
]
// The marks that turn, each with the bearing it points on as drawn.
export const TURNING: Partial<Record<MarkUnit, number>> = { sbf: 0, withdraw: 90, ambush: 90, sector: 0 }
export const turns = (s: Pick<MarkSymbol, 'unit'>): boolean => TURNING[s.unit] !== undefined
export const facingOf = (s: Pick<MarkSymbol, 'unit' | 'facing'>): number => s.facing ?? TURNING[s.unit] ?? 0
// The frame's own fill, as the standard has it.
export const FRAME_COLOURS: Record<MarkFrame, MarkColour> = { friendly: 'blue', enemy: 'red', neutral: 'green', unknown: 'yellow' }
// The fills, light as on a printed overlay so the map shows through the label beside it.
export const SYMBOL_FILLS: Record<MarkColour, string> = { blue: '#80e0ff', red: '#ff8080', green: '#aaffaa', yellow: '#ffff80', purple: '#e0a8ff', white: '#ffffff' }
// The ink of a free-standing mark, dark enough to read on the map sheet.
export const SYMBOL_INKS: Record<MarkColour, string> = { blue: '#1b3f9c', red: '#c3201c', green: '#1f6b2e', yellow: '#d4a017', purple: '#6b2fa0', white: '#ffffff' }

// What a symbol says in words: "Enemy infantry", or "Enemy" for a frame with no type. MANPAD keeps its capitals.
export function symbolLabel(s: MarkSymbol): string {
  const unit = UNIT_LABELS[s.unit]
  if (isAction(s)) return unit
  return s.unit === 'none' ? FRAME_LABELS[s.frame] : `${FRAME_LABELS[s.frame]} ${unit === unit.toUpperCase() ? unit : unit.toLowerCase()}`
}

// A symbol as sent or stored, or undefined when it is not one. A colour not on the list falls back to the frame's; a
// bearing is kept only for a mark that turns.
export function cleanSymbol(value: unknown): MarkSymbol | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  const frame = MARK_FRAMES.find((f) => f === v.frame)
  const unit = MARK_UNITS.find((u) => u === v.unit)
  if (!frame || !unit) return undefined
  const facing = turns({ unit }) && typeof v.facing === 'number' && Number.isFinite(v.facing) ? ((Math.round(v.facing) % 360) + 360) % 360 : undefined
  return { frame, unit, colour: MARK_COLOURS.find((c) => c === v.colour) ?? FRAME_COLOURS[frame], ...(facing !== undefined ? { facing } : {}) }
}
export const MARK_PENS = ['black', 'red', 'blue', 'green'] as const
export const MARK_LIMITS = { title: 60, body: 2000, strokePoints: 1500, strokesAtOnce: 200, stringPins: 30, reply: 1000 } as const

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
