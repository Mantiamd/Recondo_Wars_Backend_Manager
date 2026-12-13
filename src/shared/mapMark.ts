// What a player may put on the Operations Map from the team board (docs/PLAYER_ACCESS_PROPOSAL.md section 6.1,
// kind 2): a pinned note, grease pencil lines, or a string from pin to pin. The players' page builds one of these and
// signs it; the app checks it with the TOC Map's own rules (cleanNewNote, cleanStrokes, cleanString in tocMap.ts) and
// stores it as a map_note, map_stroke or map_string. Points are in map metres, as the TOC Map keeps them.
//
// It imports nothing, because the players' page imports it and is published in the clear. The values below mirror
// the TOC Map's own (OWN_PAPERS, PENS, LIMITS); tests/mapMark.test.ts checks that they agree.

export type MarkPoint = [number, number]

export type MapMark =
  | { op: 'pin'; map: string; pos: MarkPoint; paper: string; title: string; body: string }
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
