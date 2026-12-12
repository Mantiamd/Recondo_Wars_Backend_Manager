import type { TeamBoard } from './board'
import { normalizeGrid } from './rw2/contract'

// Headlines for the group's Discord channel (docs/OPEN_BOARDS_PROPOSAL.md section 8). The site is open, so a headline
// says in words what is new, but only from the board's own fields after it is filtered: never more than the board
// shows, and nothing of the enemy. tests/announce.test.ts checks this.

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

// A board's words, cut short for one line.
const short = (text: string, most = 90): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= most ? one : `${one.slice(0, most - 1).trimEnd()}…`
}

// The start of a new order's headline, which also brings a link that opens the board at the order.
export const ORDER_READY = 'Order out'
// The part of a board's address that opens it at the order (src/web/main.tsx).
export const ORDER_ANCHOR = 'order'

export function boardMarks(board: TeamBoard): BoardMark[] {
  const marks: BoardMark[] = []
  for (const item of board.items) {
    if (!item.active) continue
    const what = item.callOut ? 'Call-out' : item.kind === 'leads' ? 'New lead' : 'New tasking'
    marks.push({ key: `item:${item.id}`, kind: 'tasking', line: `${what}: ${short(item.target || item.type)}${near(item.grid)}` })
  }
  for (const report of board.reports) marks.push({ key: `report:${report.id}`, kind: 'report', line: `Intel report: ${short(report.subject)}${near(report.grid)}` })
  for (const spot of board.spotReports) {
    if (spot.old || spot.source?.endsWith(FROM_THE_BOARD)) continue
    marks.push({ key: `spot:${spot.id}`, kind: 'spot', line: `Spot report: ${short(spot.belief)}${near(spot.grid)}` })
  }
  if (board.order) marks.push({ key: `order:${board.order.mission}:${board.order.writtenAt}`, kind: 'order', line: `${ORDER_READY}: ${short(board.order.title)}` })
  for (const frago of board.order?.fragos ?? []) marks.push({ key: `frago:${board.order!.mission}:${frago.day}`, kind: 'order', line: `FRAGO for day ${frago.day}: ${short(frago.title)}` })
  if (board.afterAction) marks.push({ key: `afterAction:${board.afterAction.mission}`, kind: 'afterAction', line: `After action report: ${short(board.afterAction.title)}` })
  for (const entry of board.journal.entries) marks.push({ key: `journal:${entry.cycle}`, kind: 'journal', line: `Unit journal: ${short(entry.title)}` })
  return marks
}

// What is new on a board since the marks last announced, less the kinds switched off.
export function headlines(board: TeamBoard, announced: readonly string[], off: readonly AnnounceKind[] = []): string[] {
  const before = new Set(announced)
  return [...new Set(boardMarks(board).filter((m) => !before.has(m.key) && !off.includes(m.kind)).map((m) => m.line))]
}

// The message for the group's channel about one team's board: the campaign and team, the lines, and links Discord
// shows by their words only: "Read the Order" with a new order, opening the board at it, and the board itself.
// `url` is the board's own address (site#campaign/team).
export function announcement(where: string, lines: readonly string[], url: string | undefined): string {
  const head = `**New in ${where}**`
  const body = lines.map((l) => `• ${l}`).join('\n')
  const order = url && lines.some((l) => l.startsWith(`${ORDER_READY}:`)) ? `\n[Read the Order](${url}/${ORDER_ANCHOR})` : ''
  const link = url ? `\n[Team Boards](${url})` : ''
  return `${head}\n${body}${order}${link}`
}
