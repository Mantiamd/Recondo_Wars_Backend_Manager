import type { DatabaseSync } from 'node:sqlite'
import type { OtherSideDraft, OtherSidePage, Release } from '../../shared/otherSide'
import type { CampaignStore } from './campaignStore'

// Keeps The Other Side in the campaign file (schema version 25): the draft the game master works on, and the copy that was
// released, frozen as it was read. Two rows at most. Whether players may see the released one is otherSideOpen's to say
// (shared/otherSide.ts), never this store's. Callers must confirm the campaign exists first.

// Takes back whatever was released. A campaign that is reopened, or whose file comes from somewhere else (a snapshot, an
// import), is always locked.
export const lockOtherSide = (db: DatabaseSync): void => void db.exec("DELETE FROM other_side WHERE state = 'released'")

export function readRelease(db: DatabaseSync): Release | undefined {
  const row = db.prepare("SELECT data FROM other_side WHERE state = 'released'").get() as { data: string } | undefined
  return row && (JSON.parse(row.data) as Release)
}

export class OtherSideStore {
  constructor(private readonly campaigns: CampaignStore) {}

  draft(campaignId: string): OtherSideDraft | undefined {
    return this.campaigns.withDb(campaignId, (db) => {
      const row = db.prepare("SELECT data FROM other_side WHERE state = 'draft'").get() as { data: string } | undefined
      return row && (JSON.parse(row.data) as OtherSideDraft)
    })
  }

  keepDraft(campaignId: string, draft: OtherSideDraft): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare("INSERT INTO other_side (state, data) VALUES ('draft', ?) ON CONFLICT (state) DO UPDATE SET data = excluded.data").run(JSON.stringify(draft)))
  }

  released(campaignId: string): { release: Release; page: OtherSidePage } | undefined {
    return this.campaigns.withDb(campaignId, (db) => {
      const release = readRelease(db)
      const row = db.prepare("SELECT page FROM other_side WHERE state = 'released'").get() as { page: string } | undefined
      return release && row && { release, page: JSON.parse(row.page) as OtherSidePage }
    })
  }

  release(campaignId: string, release: Release, page: OtherSidePage): void {
    this.campaigns.withDb(campaignId, (db) =>
      db.prepare("INSERT INTO other_side (state, data, page) VALUES ('released', ?, ?) ON CONFLICT (state) DO UPDATE SET data = excluded.data, page = excluded.page").run(JSON.stringify(release), JSON.stringify(page))
    )
  }

  takeBack(campaignId: string): void {
    this.campaigns.withDb(campaignId, lockOtherSide)
  }
}
