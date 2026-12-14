import type { DatabaseSync } from 'node:sqlite'
import { cleanElement, cleanSymbol, isMarkTime } from '../../shared/mapMark'
import type { Point } from '../../shared/mapSearch'
import { lineKey, stringKey, type MapLink, type MapReply, type MapString, type Paper, type Pen, type PinnedNote, type PinnedNoteChange, type Stroke, type StoredMapString, type StoredStroke } from '../../shared/tocMap'
import type { CampaignStore } from './campaignStore'

// Keeps what people put on the Tactical Operations Map in the campaign file (schema version 9): the notes they
// pinned (and the map symbols, version 19) and the grease pencil lines, and the measuring strings (version 12), and
// since version 20 the replies under marks, the links between them, each mark's element and the days archived. Checks
// happen before this, in src/shared/tocMap.ts; this class only reads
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
  element?: string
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
  element?: string
  game_time?: string
  detail?: string
}

interface ReplyRow {
  id: number
  target: string
  body: string
  author: string
  made_by: string
  element: string
  game_time: string
  created_at: string
}
interface LinkRow {
  id: number
  a: string
  b: string
  author: string
  made_by: string
  created_at: string
}

// The days the game master archived, and the campaign's first day, in the setting table.
const ARCHIVED = 'toc:archivedDays'
const DAY_ONE = 'toc:dayOne'
const elementOf = (text: string | undefined) => {
  const element = cleanElement(text)
  return element ? { element } : {}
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
  ...(symbolOf(r.symbol) ? { symbol: symbolOf(r.symbol)! } : {}),
  ...elementOf(r.element)
})

const toStroke = (r: StrokeRow): Stroke => ({
  id: r.id,
  map: r.map,
  sheet: r.sheet,
  pen: r.pen as Pen,
  points: JSON.parse(r.points) as Point[],
  author: r.author ?? '',
  by: r.drawn_by === 'gm' ? 'gm' : 'player',
  createdAt: r.created_at,
  gameTime: r.game_time ?? '',
  detail: r.detail ?? '',
  ...elementOf(r.element)
})
const toReply = (r: ReplyRow): MapReply => ({ id: r.id, target: r.target, body: r.body, author: r.author, by: r.made_by === 'gm' ? 'gm' : 'player', gameTime: r.game_time, createdAt: r.created_at, ...elementOf(r.element) })
const toLink = (r: LinkRow): MapLink => ({ id: r.id, a: r.a, b: r.b, author: r.author, by: r.made_by === 'gm' ? 'gm' : 'player', createdAt: r.created_at })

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
          .prepare('INSERT INTO map_note (map, x, y, paper, title, body, pinned_by, author, game_time, created_at, updated_at, symbol, element) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(pin.map, pin.pos[0], pin.pos[1], pin.paper, pin.title, pin.body, pin.by, pin.author, pin.gameTime, pin.createdAt, pin.updatedAt, pin.symbol ? JSON.stringify(pin.symbol) : '', pin.element ?? '').lastInsertRowid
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
    this.campaigns.withDb(campaignId, (db) =>
      inOne(db, () => {
        db.prepare('DELETE FROM map_note WHERE id = ?').run(id)
        this.dropTalk(db, [`pin:${id}`])
      })
    )
  }

  // A mark taken down takes its replies and links with it.
  private dropTalk(db: DatabaseSync, keys: string[]): void {
    const replies = db.prepare('DELETE FROM map_reply WHERE target = ?')
    const links = db.prepare('DELETE FROM map_link WHERE a = ? OR b = ?')
    for (const key of keys) {
      replies.run(key)
      links.run(key, key)
    }
  }

  strokes(campaignId: string): Stroke[] {
    return this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT * FROM map_stroke ORDER BY id').all() as unknown as StrokeRow[]).map(toStroke))
  }

  // Answers the new lines' ids, in order.
  addStrokes(campaignId: string, strokes: StoredStroke[], createdAt: string): number[] {
    return this.campaigns.withDb(campaignId, (db) =>
      inOne(db, () => {
        const add = db.prepare('INSERT INTO map_stroke (map, sheet, pen, points, author, drawn_by, created_at, game_time, element) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        return strokes.map((s) => Number(add.run(s.map, s.sheet, s.pen, JSON.stringify(s.points), s.author, s.by, createdAt, s.gameTime ?? '', s.element ?? '').lastInsertRowid))
      })
    )
  }

  removeStrokes(campaignId: string, ids: number[]): void {
    this.campaigns.withDb(campaignId, (db) =>
      inOne(db, () => {
        const remove = db.prepare('DELETE FROM map_stroke WHERE id = ?')
        for (const id of ids) remove.run(id)
        this.dropTalk(db, ids.map(lineKey))
      })
    )
  }

  wipe(campaignId: string, map: string, sheet: string): void {
    this.campaigns.withDb(campaignId, (db) =>
      inOne(db, () => {
        const ids = (db.prepare('SELECT id FROM map_stroke WHERE map = ? COLLATE NOCASE AND sheet = ?').all(map, sheet) as { id: number }[]).map((r) => r.id)
        db.prepare('DELETE FROM map_stroke WHERE map = ? COLLATE NOCASE AND sheet = ?').run(map, sheet)
        this.dropTalk(db, ids.map(lineKey))
      })
    )
  }

  strings(campaignId: string): MapString[] {
    return this.campaigns.withDb(campaignId, (db) =>
      (db.prepare('SELECT * FROM map_string ORDER BY id').all() as unknown as (Omit<StrokeRow, 'sheet' | 'pen'>)[]).map((r) => ({
        id: r.id,
        map: r.map,
        points: JSON.parse(r.points) as Point[],
        author: r.author ?? '',
        by: r.drawn_by === 'gm' ? ('gm' as const) : ('player' as const),
        createdAt: r.created_at,
        gameTime: r.game_time ?? '',
        detail: r.detail ?? '',
        ...elementOf(r.element)
      }))
    )
  }

  // Answers the new string's id.
  addString(campaignId: string, string: StoredMapString, createdAt: string): number {
    return this.campaigns.withDb(campaignId, (db) =>
      Number(
        db
          .prepare('INSERT INTO map_string (map, points, author, drawn_by, created_at, game_time, element) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(string.map, JSON.stringify(string.points), string.author, string.by, createdAt, string.gameTime ?? '', string.element ?? '').lastInsertRowid
      )
    )
  }

  removeString(campaignId: string, id: number): void {
    this.campaigns.withDb(campaignId, (db) =>
      inOne(db, () => {
        db.prepare('DELETE FROM map_string WHERE id = ?').run(id)
        this.dropTalk(db, [stringKey(id)])
      })
    )
  }

  // What the maker of a line or string wrote of it.
  setDetail(campaignId: string, what: 'line' | 'string', id: number, detail: string): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare(`UPDATE ${what === 'line' ? 'map_stroke' : 'map_string'} SET detail = ? WHERE id = ?`).run(detail, id))
  }

  replies(campaignId: string): MapReply[] {
    return this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT * FROM map_reply ORDER BY id').all() as unknown as ReplyRow[]).map(toReply))
  }

  addReply(campaignId: string, reply: Omit<MapReply, 'id' | 'live'>): number {
    return this.campaigns.withDb(campaignId, (db) =>
      Number(
        db
          .prepare('INSERT INTO map_reply (target, body, author, made_by, element, game_time, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(reply.target, reply.body, reply.author, reply.by, reply.element ?? '', reply.gameTime, reply.createdAt).lastInsertRowid
      )
    )
  }

  removeReply(campaignId: string, id: number): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('DELETE FROM map_reply WHERE id = ?').run(id))
  }

  links(campaignId: string): MapLink[] {
    return this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT * FROM map_link ORDER BY id').all() as unknown as LinkRow[]).map(toLink))
  }

  addLink(campaignId: string, link: Omit<MapLink, 'id' | 'live'>): number {
    return this.campaigns.withDb(campaignId, (db) =>
      Number(db.prepare('INSERT INTO map_link (a, b, author, made_by, created_at) VALUES (?, ?, ?, ?, ?)').run(link.a, link.b, link.author, link.by, link.createdAt).lastInsertRowid)
    )
  }

  removeLink(campaignId: string, id: number): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('DELETE FROM map_link WHERE id = ?').run(id))
  }

  archivedDays(campaignId: string): number[] {
    return this.campaigns.withDb(campaignId, (db) => {
      const row = db.prepare('SELECT value FROM setting WHERE key = ?').get(ARCHIVED) as { value: string } | undefined
      try {
        const days = JSON.parse(row?.value ?? '[]') as unknown
        return Array.isArray(days) ? days.filter((d): d is number => Number.isInteger(d) && d > 0) : []
      } catch {
        return []
      }
    })
  }

  setArchivedDays(campaignId: string, days: number[]): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(ARCHIVED, JSON.stringify(days)))
  }

  // The campaign's first day: kept once worked out, so it never moves. Worked out as the earliest game time the
  // campaign's history, its notes and its intel reports hold, or `clock` (the campaign's clock) when it is earlier.
  dayOne(campaignId: string, clock: string): string {
    return this.campaigns.withDb(campaignId, (db) => {
      const kept = (db.prepare('SELECT value FROM setting WHERE key = ?').get(DAY_ONE) as { value: string } | undefined)?.value
      if (isMarkTime(kept)) return kept
      const like = "GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'"
      const row = db
        .prepare(`SELECT MIN(t) AS t FROM (SELECT game_time AS t FROM event WHERE game_time ${like} UNION ALL SELECT game_time FROM map_note WHERE game_time ${like} UNION ALL SELECT game_time FROM intel_report WHERE game_time ${like})`)
        .get() as { t: string | null }
      const first = [row.t, clock].filter(isMarkTime).sort()[0] ?? clock
      if (isMarkTime(first)) db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').run(DAY_ONE, first)
      return first
    })
  }
}
