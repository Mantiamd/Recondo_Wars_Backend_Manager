import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { Connections } from './connections'

// The app's own Player Access store (docs/OPEN_BOARDS_PROPOSAL.md section 4): players.sqlite in the app's data folder,
// beside the roster, never in a campaign file. A plain key and value table; what each key holds is the service's.
// Tokens are never here: they stay in KeyStore.
export class SiteStore {
  private readonly files = new Connections((db) => db.exec('CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL)'))

  constructor(private readonly file: string) {}

  private withDb<T>(fn: (db: DatabaseSync) => T): T {
    if (!existsSync(dirname(this.file))) mkdirSync(dirname(this.file), { recursive: true })
    return this.files.use(this.file, fn)
  }

  get(key: string): string | undefined {
    return this.withDb((db) => (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value)
  }

  put(key: string, value: string): void {
    this.withDb((db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value))
  }

  remove(key: string): void {
    this.withDb((db) => db.prepare('DELETE FROM setting WHERE key = ?').run(key))
  }
}
