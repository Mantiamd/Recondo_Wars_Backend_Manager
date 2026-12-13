import type { DatabaseSync } from 'node:sqlite'
import { cleanSymbol } from '../../shared/mapMark'
import type { Point } from '../../shared/mapSearch'
import type { MapString, Paper, Pen, PinnedNote, PinnedNoteChange, Stroke, StoredMapString, StoredStroke } from '../../shared/tocMap'
import type { CampaignStore } from './campaignStore'

// Keeps what people put on the Tactical Operations Map in the campaign file (schema version 9): the notes they
// pinned (and the map symbols, version 19) and the grease pencil lines, and the measuring strings (version 12). Checks happen before this, in src/shared/tocMap.ts; this class only reads
// and writes rows. Callers must confirm the campaign exists first (opening a missing campaign file would create it).

interface NoteRow {
  id: number
  map: string
  x: number
  y: number
  paper: string
  title: string
  body: string
  pinned_by: string
  author: string
  game_time: string
  created_at: string
  updated_at: string
  symbol?: string
}

// A symbol is kept as JSON in its own column; a paper note's is empty.
const symbolOf = (text: string | undefined) => {
  if (!text) return undefined
  try {
    return cleanSymbol(JSON.parse(text))
  } catch {
    return undefined
  }
}

interface StrokeRow {
  id: number
  map: string
  sheet: string
  pen: string
  points: string
  author?: string
  drawn_by?: string
  created_at: string
}

const toNote = (r: NoteRow): PinnedNote => ({
  id: r.id,
  map: r.map,
  pos: [r.x, r.y],
  paper: r.paper as Paper,
  title: r.title,
  body: r.body,
  by: r.pinned_by === 'gm' ? 'gm' : 'player',
  author: r.author,
  gameTime: r.game_time,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(symbolOf(r.symbol) ? { symbol: symbolOf(r.symbol)! } : {})
})

const toStroke = (r: StrokeRow): Stroke => ({ id: r.id, map: r.map, sheet: r.sheet, pen: r.pen as Pen, points: JSON.parse(r.points) as Point[], author: r.author ?? '', by: r.drawn_by === 'gm' ? 'gm' : 'player', createdAt: r.created_at })

function inOne<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

export class TocMapStore {
  constructor(private readonly campaigns: CampaignStore) {}

  pins(campaignId: string): PinnedNote[] {
    return this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT * FROM map_note ORDER BY id').all() as unknown as NoteRow[]).map(toNote))
  }

  // Answers the new note's id.
  addPin(campaignId: string, pin: Omit<PinnedNote, 'id'>): number {
    return this.campaigns.withDb(campaignId, (db) =>
      Number(
        db
          .prepare('INSERT INTO map_note (map, x, y, paper, title, body, pinned_by, author, game_time, created_at, updated_at, symbol) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(pin.map, pin.pos[0], pin.pos[1], pin.paper, pin.title, pin.body, pin.by, pin.author, pin.gameTime, pin.createdAt, pin.updatedAt, pin.symbol ? JSON.stringify(pin.symbol) : '').lastInsertRowid
      )
    )
  }

  updatePin(campaignId: string, id: number, change: PinnedNoteChange, updatedAt: string): void {
    this.campaigns.withDb(campaignId, (db) => {
      const row = db.prepare('SELECT * FROM map_note WHERE id = ?').get(id) as unknown as NoteRow | undefined
      if (!row) return
      const next = { ...toNote(row), ...change }
      db.prepare('UPDATE map_note SET x = ?, y = ?, paper = ?, title = ?, body = ?, author = ?, symbol = ?, updated_at = ? WHERE id = ?').run(next.pos[0], next.pos[1], next.paper, next.title, next.body, next.author, next.symbol ? JSON.stringify(next.symbol) : '', updatedAt, id)
    })
  }

  removePin(campaignId: string, id: number): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('DELETE FROM map_note WHERE id = ?').run(id))
  }

  strokes(campaignId: string): Stroke[] {
    return this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT * FROM map_stroke ORDER BY id').all() as unknown as StrokeRow[]).map(toStroke))
  }

  // Answers the new lines' ids, in order.
  addStrokes(campaignId: string, strokes: StoredStroke[], createdAt: string): number[] {
    return this.campaigns.withDb(campaignId, (db) =>
      inOne(db, () => {
        const add = db.prepare('INSERT INTO map_stroke (map, sheet, pen, points, author, drawn_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        return strokes.map((s) => Number(add.run(s.map, s.sheet, s.pen, JSON.stringify(s.points), s.author, s.by, createdAt).lastInsertRowid))
      })
    )
  }

  removeStrokes(campaignId: string, ids: number[]): void {
    this.campaigns.withDb(campaignId, (db) =>
      inOne(db, () => {
        const remove = db.prepare('DELETE FROM map_stroke WHERE id = ?')
        for (const id of ids) remove.run(id)
      })
    )
  }

  wipe(campaignId: string, map: string, sheet: string): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('DELETE FROM map_stroke WHERE map = ? COLLATE NOCASE AND sheet = ?').run(map, sheet))
  }

  strings(campaignId: string): MapString[] {
    return this.campaigns.withDb(campaignId, (db) =>
      (db.prepare('SELECT * FROM map_string ORDER BY id').all() as unknown as { id: number; map: string; points: string; author?: string; drawn_by?: string; created_at: string }[]).map((r) => ({
        id: r.id,
        map: r.map,
        points: JSON.parse(r.points) as Point[],
        author: r.author ?? '',
        by: r.drawn_by === 'gm' ? ('gm' as const) : ('player' as const),
        createdAt: r.created_at
      }))
    )
  }

  // Answers the new string's id.
  addString(campaignId: string, string: StoredMapString, createdAt: string): number {
    return this.campaigns.withDb(campaignId, (db) =>
      Number(db.prepare('INSERT INTO map_string (map, points, author, drawn_by, created_at) VALUES (?, ?, ?, ?, ?)').run(string.map, JSON.stringify(string.points), string.author, string.by, createdAt).lastInsertRowid)
    )
  }

  removeString(campaignId: string, id: number): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('DELETE FROM map_string WHERE id = ?').run(id))
  }
}
