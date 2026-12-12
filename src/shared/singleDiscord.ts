// A single mission's order posted to a Discord channel as an attached text file (the user's choice of 9 December
// 2026). A single mission has no team board, so unlike the campaign's Discord posts (announce.ts: only the kind and
// a 1 km square) this one carries the order's own words. It is the players' order and nothing else: the brief, the
// FRAGOs given since, and the file photos of the men the order names. Never the enemy's placements, the concept,
// the game master's guidance or the director's notes.

import { briefText } from './aiBrief'
import type { TeamBoard } from './board'
import type { MissionBrief } from './mission'

// Discord lets one webhook post carry at most ten files.
export const MAX_FILES = 10

export interface OrderFrago {
  day: number
  brief: Pick<MissionBrief, 'title' | 'sections'>
}

// The order as one text file: the order itself, then each FRAGO in the order given, under a line of its own.
export function orderFileText(brief: Pick<MissionBrief, 'title' | 'sections'>, fragos: readonly OrderFrago[] = []): string {
  const rule = '-'.repeat(60)
  const parts = [briefText(brief), ...fragos.map((f) => `${rule}\nFRAGO, DAY ${f.day}\n${rule}\n\n${briefText(f.brief)}`)]
  return `${parts.join('\n\n\n')}\n`
}

// A file name made from the mission's title: letters, digits and dashes only, so every system and Discord keep it.
export function orderFileName(title: string, document = 'Order'): string {
  const slug = (text: string) =>
    text
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
  const name = slug(title).slice(0, 80).replace(/-+$/, '') || 'Mission'
  return `${name}-${slug(document) || 'Order'}.txt`
}

// A photo's file name from the man's name, so the players can tell which is which.
export function photoFileName(name: string, index: number, type: 'jpg' | 'png'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60)
  return `${slug || `photo-${index + 1}`}.${type}`
}

// The line posted with the files: what it is, where and when. Nothing of the enemy.
export function orderPostText(input: { document: string; title: string; map: string; when: string; team?: string; fragos: number; photos: number }): string {
  const lines = [`**${input.document}: ${input.title}**`, [input.map, input.when, input.team].filter(Boolean).join(' · ')]
  const extra = [input.fragos > 0 ? `${input.fragos === 1 ? 'one FRAGO' : `${input.fragos} FRAGOs`}` : '', input.photos > 0 ? `${input.photos === 1 ? 'a file photo' : `${input.photos} file photos`}` : ''].filter(Boolean)
  lines.push(`The full order is attached${extra.length > 0 ? `, with ${extra.join(' and ')}` : ''}.`)
  return lines.join('\n').slice(0, 2000)
}

// A campaign team's order posted to its own channel (the user's choice of 11 December 2026): the one campaign post
// that carries an order's words, pressed by the Game Master, never sent on its own. It is built from the team's board
// alone (board.ts), so it holds exactly what the team reads there: the order's title and paragraphs, the FRAGOs the
// team has been given, and the file photos, never the director's notes or anything of the enemy. Undefined when the
// board has no order.
export function teamOrderPost(board: TeamBoard, document: string, map: string): { content: string; fileName: string; text: string; photos: { name: string; dataUrl: string }[] } | undefined {
  const order = board.order
  if (!order) return undefined
  const title = order.title.split('\n')[0]!.trim() || 'Order'
  // The board lists the FRAGOs newest first; the file gives them in the order they were sent.
  const fragos = [...(order.fragos ?? [])].reverse().map((f) => ({ day: f.day, brief: { title: f.title, sections: f.sections } }))
  const photos = (order.photos ?? []).slice(0, MAX_FILES - 1).map((p) => ({ name: p.name, dataUrl: p.image }))
  return {
    content: orderPostText({ document, title, map, when: board.gameTimeText, team: board.team.name, fragos: fragos.length, photos: photos.length }),
    fileName: orderFileName(title, document),
    text: orderFileText({ title: order.title, sections: order.sections }, fragos),
    photos
  }
}
