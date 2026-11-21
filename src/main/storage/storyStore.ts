import type { NewStoryEntry, StoryEntry, StoryKind, StoryView } from '../../shared/aiStory'
import type { CampaignStore } from './campaignStore'

// Keeps the campaign's story in the campaign file (schema version 10): the background, an account of each mission
// and the running account of the campaign, each in the game master's view and the players' view. One row for each
// kind, view and cycle: writing one again replaces it. Callers must confirm the campaign exists first.

interface Row {
  id: number
  kind: string
  view: string
  cycle: number
  title: string
  text: string
  game_time: string
  created_at: string
}

const toEntry = (r: Row): StoryEntry => ({ id: r.id, kind: r.kind as StoryKind, view: r.view as StoryView, cycle: r.cycle, title: r.title, text: r.text, gameTime: r.game_time, createdAt: r.created_at })

export class StoryStore {
  constructor(private readonly campaigns: CampaignStore) {}

  all(campaignId: string): StoryEntry[] {
    return this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT * FROM story ORDER BY id').all() as unknown as Row[]).map(toEntry))
  }

  edit(campaignId: string, id: number, title: string, text: string): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('UPDATE story SET title = ?, text = ? WHERE id = ?').run(title, text, id))
  }

  put(campaignId: string, entries: NewStoryEntry[]): void {
    this.campaigns.withDb(campaignId, (db) => {
      const put = db.prepare(
        `INSERT INTO story (kind, view, cycle, title, text, game_time, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (kind, view, cycle) DO UPDATE SET title = excluded.title, text = excluded.text, game_time = excluded.game_time, created_at = excluded.created_at`
      )
      db.exec('BEGIN')
      try {
        for (const e of entries) put.run(e.kind, e.view, e.cycle, e.title, e.text, e.gameTime, e.createdAt)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }
}
