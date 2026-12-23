import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { MapListSummary, MapPlace, MapSectionSummary, MapSummary, NewMapPlace, PlaceKind } from '../../shared/mapLibrary'
import { gridOf, type Terrain } from '../../shared/mapSearch'
import { isWorldName } from '../../shared/maps'
import type { Box, MapFeature, MapIndexDoc } from '../../shared/rw2/mapIndex'
import { Connections, inTransaction, migrateTo } from './connections'

// The map library: one SQLite file per terrain (<worldname>.sqlite in the maps folder), shared by every campaign
// on that terrain. It holds what RW_2's Map Index export says about the terrain, the text that was imported, and
// the user's notes.
//
// Every entry of every section goes into one feature table. The columns are only what the app searches by; the
// entry itself is kept whole as JSON, so a field the mod adds later is stored without a schema change.
const MIGRATIONS: string[] = [
  `CREATE TABLE map (
     world_name TEXT PRIMARY KEY,
     world_size REAL NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     updated_at TEXT NOT NULL
   );
   CREATE TABLE section (
     name TEXT PRIMARY KEY,
     format_version INTEGER NOT NULL,
     header TEXT NOT NULL,
     lists TEXT NOT NULL,
     imported_at TEXT NOT NULL,
     source_file TEXT NOT NULL
   );
   CREATE TABLE feature (
     section TEXT NOT NULL,
     list TEXT NOT NULL,
     position INTEGER NOT NULL,
     fid TEXT,
     kind TEXT,
     grid TEXT,
     min_x REAL,
     min_y REAL,
     max_x REAL,
     max_y REAL,
     data TEXT NOT NULL,
     PRIMARY KEY (section, list, position)
   ) WITHOUT ROWID;
   CREATE INDEX feature_box ON feature (section, list, min_x, max_x);
   CREATE TABLE source (
     kind TEXT PRIMARY KEY,
     file_name TEXT NOT NULL,
     sha256 TEXT NOT NULL,
     imported_at TEXT NOT NULL,
     text TEXT NOT NULL
   )`,
  // 2: places the user names on the map. They are not part of the imported data, so an import leaves them alone.
  `CREATE TABLE place (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     kind TEXT NOT NULL,
     x REAL NOT NULL,
     y REAL NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL
   )`,
  // 3: the size and time of the bundled file a map was read from, so an unchanged one need not be read again to know it.
  `ALTER TABLE source ADD COLUMN stamp TEXT NOT NULL DEFAULT ''`
]

const migrate = (db: DatabaseSync): void => migrateTo(db, MIGRATIONS, 'This map was saved by a newer version of the app.')

function readSummary(db: DatabaseSync): MapSummary | undefined {
  const map = db.prepare('SELECT * FROM map LIMIT 1').get() as { world_name: string; world_size: number; notes: string; updated_at: string } | undefined
  if (!map) return undefined
  const counts = db.prepare('SELECT section, list, kind, COUNT(*) AS n FROM feature GROUP BY section, list, kind').all() as {
    section: string
    list: string
    kind: string | null
    n: number
  }[]
  const rows = db.prepare('SELECT * FROM section ORDER BY rowid').all() as {
    name: string
    format_version: number
    lists: string
    imported_at: string
    source_file: string
  }[]
  const sections: MapSectionSummary[] = rows.map((row) => ({
    name: row.name,
    formatVersion: row.format_version,
    importedAt: row.imported_at,
    sourceFile: row.source_file,
    lists: (JSON.parse(row.lists) as string[]).map((list): MapListSummary => {
      const mine = counts.filter((c) => c.section === row.name && c.list === list)
      const kinds = Object.fromEntries(mine.filter((c) => c.kind !== null).map((c) => [c.kind!, c.n]))
      return { name: list, count: mine.reduce((sum, c) => sum + c.n, 0), kinds }
    })
  }))
  const places = (db.prepare('SELECT id, name, kind, x, y, notes FROM place ORDER BY name, id').all() as { id: number; name: string; kind: string; x: number; y: number; notes: string }[]).map(
    (p): MapPlace => ({ id: p.id, name: p.name, kind: p.kind as PlaceKind, pos: [p.x, p.y], grid: gridOf([p.x, p.y]), notes: p.notes })
  )
  return { worldName: map.world_name, worldSize: map.world_size, notes: map.notes, updatedAt: map.updated_at, sections, places }
}

export class MapStore {
  private readonly files = new Connections(migrate)

  // How many imports this store has made, so a reader that keeps a map's terrain can tell at once that it changed.
  imports = 0

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  // Arma compares world names ignoring case, so the file name does too.
  private file(worldName: string): string {
    if (!isWorldName(worldName)) throw new Error(`Invalid map name '${worldName}'`)
    return join(this.dir, `${worldName.toLowerCase()}.sqlite`)
  }

  private withDb<T>(worldName: string, fn: (db: DatabaseSync) => T): T {
    return this.files.use(this.file(worldName), fn)
  }

  // A file that can't be read is skipped rather than hiding every other map.
  list(): MapSummary[] {
    const maps: MapSummary[] = []
    for (const name of readdirSync(this.dir)) {
      const worldName = name.replace(/\.sqlite$/, '')
      if (!name.endsWith('.sqlite') || !isWorldName(worldName)) continue
      try {
        const summary = this.get(worldName)
        if (summary) maps.push(summary)
      } catch {
        // Unreadable or from a newer version; leave it out of the list.
      }
    }
    return maps.sort((a, b) => a.worldName.localeCompare(b.worldName))
  }

  get(worldName: string): MapSummary | undefined {
    if (!isWorldName(worldName) || !existsSync(this.file(worldName))) return undefined
    return this.withDb(worldName, readSummary)
  }

  // Whether the library holds anything of the map, without counting what (get does).
  has(worldName: string): boolean {
    return existsSync(this.file(worldName)) && this.withDb(worldName, (db) => db.prepare('SELECT 1 FROM map LIMIT 1').get() !== undefined)
  }

  // Which file the stored full Map Index came from, so a bundled map is only re-read when its file changes.
  indexSource(worldName: string): { fileName: string; sha256: string; stamp: string } | undefined {
    if (!this.has(worldName)) return undefined
    return this.withDb(worldName, (db) => {
      const row = db.prepare("SELECT file_name, sha256, stamp FROM source WHERE kind = 'mapIndex'").get() as { file_name: string; sha256: string; stamp: string } | undefined
      return row && { fileName: row.file_name, sha256: row.sha256, stamp: row.stamp }
    })
  }

  // Notes the size and time the bundled file has now, its text being what is stored.
  stampIndex(worldName: string, stamp: string): void {
    this.withDb(worldName, (db) => db.prepare("UPDATE source SET stamp = ? WHERE kind = 'mapIndex'").run(stamp))
  }

  // Stores a document already read with readMapIndex. A full Map Index replaces everything known about the
  // terrain; a single section replaces only that section. Notes are kept either way.
  importIndex(doc: MapIndexDoc, source: { fileName: string; text: string }, now = new Date()): MapSummary {
    this.imports++
    const existing = this.get(doc.map)
    if (existing && !doc.complete && existing.worldSize !== doc.worldSize) {
      throw new Error(`This file says the map is ${doc.worldSize} m across, but the stored map is ${existing.worldSize} m. Import the full Map Index instead.`)
    }
    const stamp = now.toISOString()
    this.withDb(doc.map, (db) => {
      inTransaction(db, () => {
        db.prepare(
          `INSERT INTO map (world_name, world_size, updated_at) VALUES (?, ?, ?)
           ON CONFLICT (world_name) DO UPDATE SET world_size = excluded.world_size, updated_at = excluded.updated_at`
        ).run(existing?.worldName ?? doc.map, doc.worldSize, stamp)

        if (doc.complete) {
          db.exec('DELETE FROM feature; DELETE FROM section; DELETE FROM source')
        } else {
          for (const section of doc.sections) {
            db.prepare('DELETE FROM feature WHERE section = ?').run(section.name)
            db.prepare('DELETE FROM section WHERE name = ?').run(section.name)
          }
        }

        const addSection = db.prepare('INSERT INTO section (name, format_version, header, lists, imported_at, source_file) VALUES (?, ?, ?, ?, ?, ?)')
        const addFeature = db.prepare(
          'INSERT INTO feature (section, list, position, fid, kind, grid, min_x, min_y, max_x, max_y, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        for (const section of doc.sections) {
          addSection.run(section.name, section.formatVersion, JSON.stringify(section.header), JSON.stringify(section.lists.map((l) => l.name)), stamp, source.fileName)
          for (const list of section.lists) {
            list.features.forEach((f, position) => {
              const [minX, minY, maxX, maxY] = f.box ?? [null, null, null, null]
              addFeature.run(section.name, list.name, position, f.id ?? null, f.kind ?? null, f.grid ?? null, minX, minY, maxX, maxY, JSON.stringify(f.data))
            })
          }
        }

        db.prepare('INSERT OR REPLACE INTO source (kind, file_name, sha256, imported_at, text) VALUES (?, ?, ?, ?, ?)').run(
          doc.complete ? 'mapIndex' : doc.sections[0]!.name,
          source.fileName,
          createHash('sha256').update(source.text).digest('hex'),
          stamp,
          source.text
        )
      })
    })
    return this.get(doc.map)!
  }

  // Expects notes already checked with cleanMapNotes.
  setNotes(worldName: string, notes: string, now = new Date()): MapSummary | undefined {
    if (!this.get(worldName)) return undefined
    this.withDb(worldName, (db) => db.prepare('UPDATE map SET notes = ?, updated_at = ?').run(notes, now.toISOString()))
    return this.get(worldName)
  }

  // Expects a place already checked with cleanPlace.
  addPlace(worldName: string, place: NewMapPlace, now = new Date()): MapSummary | undefined {
    if (!this.get(worldName)) return undefined
    this.withDb(worldName, (db) =>
      db.prepare('INSERT INTO place (name, kind, x, y, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(place.name, place.kind, place.pos[0], place.pos[1], place.notes, now.toISOString())
    )
    return this.get(worldName)
  }

  removePlace(worldName: string, id: number): MapSummary | undefined {
    if (!this.get(worldName)) return undefined
    this.withDb(worldName, (db) => db.prepare('DELETE FROM place WHERE id = ?').run(id))
    return this.get(worldName)
  }

  // Everything imported for the terrain, for the searches in shared/mapSearch.
  terrain(worldName: string): Terrain | undefined {
    const map = this.get(worldName)
    if (!map) return undefined
    return this.withDb(worldName, (db) => {
      const rows = db.prepare('SELECT section, list, fid, kind, grid, min_x, min_y, max_x, max_y, data FROM feature ORDER BY section, list, position').all() as {
        section: string
        list: string
        fid: string | null
        kind: string | null
        grid: string | null
        min_x: number | null
        min_y: number | null
        max_x: number | null
        max_y: number | null
        data: string
      }[]
      const lists: Terrain['lists'] = {}
      for (const r of rows) {
        ;(lists[`${r.section}.${r.list}`] ??= []).push({
          id: r.fid ?? undefined,
          kind: r.kind ?? undefined,
          grid: r.grid ?? undefined,
          box: r.min_x === null ? undefined : [r.min_x, r.min_y!, r.max_x!, r.max_y!],
          data: JSON.parse(r.data)
        })
      }
      return { worldName: map.worldName, worldSize: map.worldSize, lists }
    })
  }

  // Every entry of one list that touches the box, in the order the mod wrote them. The base for placement and
  // route searches.
  featuresIn(worldName: string, section: string, list: string, box: Box): MapFeature[] {
    if (!this.get(worldName)) return []
    const [minX, minY, maxX, maxY] = box
    return this.withDb(worldName, (db) => {
      const rows = db
        .prepare(
          `SELECT fid, kind, grid, min_x, min_y, max_x, max_y, data FROM feature
           WHERE section = ? AND list = ? AND min_x <= ? AND max_x >= ? AND min_y <= ? AND max_y >= ?
           ORDER BY position`
        )
        .all(section, list, maxX, minX, maxY, minY) as {
        fid: string | null
        kind: string | null
        grid: string | null
        min_x: number
        min_y: number
        max_x: number
        max_y: number
        data: string
      }[]
      return rows.map((r) => ({
        id: r.fid ?? undefined,
        kind: r.kind ?? undefined,
        grid: r.grid ?? undefined,
        box: [r.min_x, r.min_y, r.max_x, r.max_y],
        data: JSON.parse(r.data)
      }))
    })
  }
}
