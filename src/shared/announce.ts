import type { TeamBoard } from './board'
import { normalizeGrid } from './rw2/contract'

// Headlines for a team's Discord channel (docs/PLAYER_ACCESS_PROPOSAL.md section 8). They are built from the team's
// board after it is filtered, so they can carry no more than the board does, and they carry far less: the kind of
// thing that is new and, at most, the 1 km square it is in. Never a report's words, a target, a title or a name.
// tests/announce.test.ts checks this.

export const ANNOUNCE_KINDS = ['tasking', 'report', 'spot', 'order', 'afterAction', 'journal'] as const
export type AnnounceKind = (typeof ANNOUNCE_KINDS)[number]

export const ANNOUNCE_LABELS: Record<AnnounceKind, string> = {
  tasking: 'A new tasking or lead',
  report: 'A new intel report',
  spot: 'A new spot report (not the ones players send, which get a receipt)',
  order: 'The order ready',
  afterAction: 'The after action report ready',
  journal: 'A new journal entry'
}

// The end of the source a spot report sent from a team board is given (PlayerAccessService.collect). Those are not
// announced: the player already had a receipt for it.
export const FROM_THE_BOARD = 'from the team board'

// One thing on a board that can be new: a key that stays the same from one Publish to the next, and its headline.
export interface BoardMark {
  key: string
  kind: AnnounceKind
  line: string
}

// The 1 km square of a grid, as the map tools write it ("0512"), or nothing.
export function squareOf(grid: string | undefined): string | undefined {
  const g = grid === undefined ? undefined : normalizeGrid(grid)
  return g ? `${g.slice(0, 2)}${g.slice(4, 6)}` : undefined
}

const near = (grid: string | undefined): string => {
  const square = squareOf(grid)
  return square ? ` (grid square ${square})` : ''
}

// The headline of a new order, which also brings a link that opens the board at the order.
export const ORDER_READY = 'The order is ready.'
// The part of the board's address that opens it at the order, once the player has signed in (src/web/main.tsx).
export const ORDER_ANCHOR = 'order'

export function boardMarks(board: TeamBoard): BoardMark[] {
  const marks: BoardMark[] = []
  for (const item of board.items) {
    if (!item.active) continue
    const what = item.callOut ? 'call-out' : item.kind === 'leads' ? 'lead' : 'tasking'
    marks.push({ key: `item:${item.id}`, kind: 'tasking', line: `New ${what}${near(item.grid)}.` })
  }
  for (const report of board.reports) marks.push({ key: `report:${report.id}`, kind: 'report', line: `New intel report${near(report.grid)}.` })
  for (const spot of board.spotReports) {
    if (spot.old || spot.source?.endsWith(FROM_THE_BOARD)) continue
    marks.push({ key: `spot:${spot.id}`, kind: 'spot', line: `New spot report${near(spot.grid)}.` })
  }
  if (board.order) marks.push({ key: `order:${board.order.mission}:${board.order.writtenAt}`, kind: 'order', line: ORDER_READY })
  if (board.afterAction) marks.push({ key: `afterAction:${board.afterAction.mission}`, kind: 'afterAction', line: 'The after action report is ready.' })
  for (const entry of board.journal.entries) marks.push({ key: `journal:${entry.cycle}`, kind: 'journal', line: 'A new entry in the unit journal.' })
  return marks
}

// What is new on a board since the marks last announced, less the kinds switched off. Several of the same headline
// become one with a count.
export function headlines(board: TeamBoard, announced: readonly string[], off: readonly AnnounceKind[] = []): string[] {
  const before = new Set(announced)
  const lines = boardMarks(board)
    .filter((m) => !before.has(m.key) && !off.includes(m.kind))
    .map((m) => m.line)
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1)
  return [...counts].map(([line, n]) => (n === 1 ? line : `${line} (×${n})`))
}

// The message for a team's channel, ending with a link Discord shows as "Team Boards" only; with a new order, first
// a link shown as "Read the Order" that opens the board at the order once the player has signed in (the user,
// 11 December 2026).
export function announcement(team: string, lines: readonly string[], url: string | undefined): string {
  const head = `**New on ${team}'s board**`
  const body = lines.map((l) => `• ${l}`).join('\n')
  const order = url && lines.includes(ORDER_READY) ? `\n[Read the Order](${url.split('#')[0]}#${ORDER_ANCHOR})` : ''
  const link = url ? `\n[Team Boards](${url})` : ''
  return `${head}\n${body}${order}${link}`
}
