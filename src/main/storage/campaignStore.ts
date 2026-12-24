import { isGameTime, startingGameTime } from '../../shared/mission'
import { cleanCampaignAssets, startingCampaignAssets, type CampaignAssets } from '../../shared/assets/campaign'
import { randomInt } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isAggressorId } from '../../shared/aggressors'
import { isCampaignId, makeCampaignId, type CampaignSnapshot, type CampaignSummary, type NewCampaign, type UnreadableSave } from '../../shared/campaign'
import { ENDED_KEY, readEnded } from '../../shared/ending'
import { lockOtherSide } from './otherSideStore'
import { getProfile, isProfileId } from '../../shared/profiles'
import { Connections, inTransaction, migrateTo } from './connections'
import { keepCopy, snapshotFiles } from './snapshots'

// One SQLite file per campaign (<id>.sqlite in the campaigns folder), so a campaign can be copied, backed up or
// deleted as a single file. node:sqlite ships with Electron's Node, so there is no native module to rebuild.
//
// Schema versions are tracked with PRAGMA user_version; add a step to MIGRATIONS for every change and never edit
// a step that has shipped.
const MIGRATIONS: string[] = [
  // 1: the campaign record.
  `CREATE TABLE campaign (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     profile_id TEXT NOT NULL,
     cycle INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     last_opened_at TEXT NOT NULL
   )`,
  // 2: Aggressor profile and the AO's maps. Campaigns from version 1 default to NVA and no maps.
  `ALTER TABLE campaign ADD COLUMN aggressor_id TEXT NOT NULL DEFAULT 'nva';
   CREATE TABLE campaign_map (
     world_name TEXT PRIMARY KEY COLLATE NOCASE,
     position INTEGER NOT NULL
   )`,
  // 3: the briefing officer's intel reports and leads / taskings (decision D17).
  `CREATE TABLE intel_report (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     cycle INTEGER NOT NULL,
     source TEXT NOT NULL,
     reliability TEXT NOT NULL,
     credibility INTEGER NOT NULL,
     map TEXT,
     grid TEXT,
     subject TEXT NOT NULL,
     body TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE TABLE mission_item (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL,
     cycle INTEGER NOT NULL,
     mission_type TEXT NOT NULL,
     target TEXT NOT NULL,
     map TEXT,
     grid TEXT,
     summary TEXT NOT NULL,
     expires_cycle INTEGER,
     status TEXT NOT NULL,
     response TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  // 4: the campaign's own copy of its enemy's assets, one row per faction, kept whole as JSON. A campaign with no
  // rows (made before this step) uses the faction files as they are.
  `CREATE TABLE faction_assets (
     faction TEXT PRIMARY KEY,
     position INTEGER NOT NULL,
     data TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  // 5: the campaign's world and its history. Every theater, area, world entity, team, person and belief is a row
  // of world_record, kept whole as JSON and described in shared/world.ts, so a new field needs no schema step.
  // event is the history and audit trail: it is only ever added to, by the change service (worldStore.ts).
  // game_time and proposal_id are filled once the game clock and AI proposals exist.
  `CREATE TABLE world_record (
     tbl TEXT NOT NULL,
     id INTEGER NOT NULL,
     data TEXT NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     PRIMARY KEY (tbl, id)
   ) WITHOUT ROWID;
   CREATE TABLE world_seq (
     tbl TEXT PRIMARY KEY,
     next INTEGER NOT NULL
   );
   CREATE TABLE event (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at TEXT NOT NULL,
     cycle INTEGER NOT NULL,
     kind TEXT NOT NULL,
     actor TEXT NOT NULL,
     tbl TEXT NOT NULL,
     record_id INTEGER NOT NULL,
     scope TEXT NOT NULL,
     summary TEXT NOT NULL,
     reason TEXT NOT NULL DEFAULT '',
     before TEXT,
     after TEXT,
     corrects INTEGER,
     game_time TEXT,
     proposal_id INTEGER
   );
   CREATE INDEX event_record ON event (tbl, record_id)`,
  // 6: the manual loop. game_time is the campaign clock (empty until first read, then the profile's start date).
  // mission holds one mission per cycle, kept whole as JSON (shared/mission.ts). exchange_log keeps every import
  // written and every export pasted, word for word. setting holds per-campaign options such as mission folders.
  `ALTER TABLE campaign ADD COLUMN game_time TEXT NOT NULL DEFAULT '';
   CREATE TABLE mission (
     cycle INTEGER PRIMARY KEY,
     status TEXT NOT NULL,
     data TEXT NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE exchange_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     cycle INTEGER NOT NULL,
     direction TEXT NOT NULL,
     at TEXT NOT NULL,
     sha256 TEXT NOT NULL,
     text TEXT NOT NULL,
     note TEXT NOT NULL DEFAULT ''
   );
   CREATE TABLE setting (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  // 7: the AI core. ai_run keeps every call to the model in full: what was sent, what came back, the tokens used
  // and the estimated cost. proposal keeps every change the model proposed and what became of it. Neither ever
  // holds the API key.
  `CREATE TABLE ai_run (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at TEXT NOT NULL,
     cycle INTEGER NOT NULL,
     job TEXT NOT NULL,
     model TEXT NOT NULL,
     effort TEXT NOT NULL,
     status TEXT NOT NULL,
     input_tokens INTEGER NOT NULL DEFAULT 0,
     output_tokens INTEGER NOT NULL DEFAULT 0,
     cache_read_tokens INTEGER NOT NULL DEFAULT 0,
     cache_write_tokens INTEGER NOT NULL DEFAULT 0,
     cost REAL NOT NULL DEFAULT 0,
     duration_ms INTEGER NOT NULL DEFAULT 0,
     prompt TEXT NOT NULL,
     reply TEXT NOT NULL DEFAULT '',
     summary TEXT NOT NULL DEFAULT '',
     error TEXT NOT NULL DEFAULT ''
   );
   CREATE TABLE proposal (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     run_id INTEGER NOT NULL,
     cycle INTEGER NOT NULL,
     at TEXT NOT NULL,
     job TEXT NOT NULL,
     change TEXT NOT NULL,
     summary TEXT NOT NULL,
     reason TEXT NOT NULL,
     problem TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL,
     decided_at TEXT,
     note TEXT NOT NULL DEFAULT '',
     event_id INTEGER
   )`,
  // 8: several teams (decision B22). A lead or tasking is addressed to one team; older ones are for whichever team
  // is working.
  `ALTER TABLE mission_item ADD COLUMN team INTEGER`,
  // 9: the Tactical Operations Map (shared/tocMap.ts). map_note holds the notes people pinned, at a position in
  // map metres; map_stroke the grease pencil lines, each kept whole as a JSON list of points. The notes the app
  // pins itself are worked out from the campaign each time and are not stored.
  `CREATE TABLE map_note (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     map TEXT NOT NULL,
     x REAL NOT NULL,
     y REAL NOT NULL,
     paper TEXT NOT NULL,
     title TEXT NOT NULL,
     body TEXT NOT NULL DEFAULT '',
     pinned_by TEXT NOT NULL,
     author TEXT NOT NULL DEFAULT '',
     game_time TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE map_stroke (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     map TEXT NOT NULL,
     sheet TEXT NOT NULL,
     pen TEXT NOT NULL,
     points TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  // 10: the campaign's story (shared/aiStory.ts): the background, an account of each mission and the running
  // account of the campaign, each kept once for the game master and once for the players.
  `CREATE TABLE story (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL,
     view TEXT NOT NULL,
     cycle INTEGER NOT NULL,
     title TEXT NOT NULL,
     text TEXT NOT NULL,
     game_time TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     UNIQUE (kind, view, cycle)
   )`,
  // 11: what the file is: a campaign, or a single mission (shared/single.ts).
  `ALTER TABLE campaign ADD COLUMN kind TEXT NOT NULL DEFAULT 'campaign'`,
  // 12: the strings run from push pin to push pin on the Tactical Operations Map to measure with, each kept
  // whole as a JSON list of its pins in map metres.
  `CREATE TABLE map_string (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     map TEXT NOT NULL,
     points TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  // 13: the intel behind a lead or tasking (the report ids it rests on, as a JSON list), and the game time each intel
  // report was filed at, so the team can weigh how good and how fresh each lead's intel is.
  `ALTER TABLE mission_item ADD COLUMN basis TEXT;
   ALTER TABLE intel_report ADD COLUMN game_time TEXT`,
  // 14: call-outs (emergency taskings that replace a planned mission), marked on the lead or tasking as JSON.
  `ALTER TABLE mission_item ADD COLUMN call_out TEXT`,
  // 15: the campaign plan's step a lead or tasking was issued for (shared/campaignPlan.ts).
  `ALTER TABLE mission_item ADD COLUMN plan_step INTEGER`,
  // 16: a follow-on given to a team in the field during a night out (shared/briefing.ts), as JSON: its mission's first
  // cycle and the day it was given for.
  `ALTER TABLE mission_item ADD COLUMN follow_on TEXT`,
  // 17: who drew each grease pencil line and ran each string on the Tactical Operations Map, shown when the pointer
  // rests on it. Empty for those from before.
  `ALTER TABLE map_stroke ADD COLUMN author TEXT NOT NULL DEFAULT '';
   ALTER TABLE map_string ADD COLUMN author TEXT NOT NULL DEFAULT ''`,
  // 18: whether a player or the game master drew each line and ran each string, so players may erase a player's from
  // the team board and never the TOC's. Those from before names were kept cannot be told apart, and are taken as the
  // TOC's.
  `ALTER TABLE map_stroke ADD COLUMN drawn_by TEXT NOT NULL DEFAULT 'player';
   ALTER TABLE map_string ADD COLUMN drawn_by TEXT NOT NULL DEFAULT 'player';
   UPDATE map_stroke SET drawn_by = 'gm' WHERE author IN ('', 'The TOC');
   UPDATE map_string SET drawn_by = 'gm' WHERE author IN ('', 'The TOC')`,
  // 19: a pinned note may be a military map symbol (frame, unit and colour as JSON; empty for a paper note).
  `ALTER TABLE map_note ADD COLUMN symbol TEXT NOT NULL DEFAULT ''`,
  // 20: organizing the Operations Map (the user, 13 December 2026). Each mark keeps the element its sender is with
  // (Ground, Air, Boat) and lines and strings their game time and a detail; replies under marks and links between them
  // have tables of their own, naming marks by key ("pin:3", "line:12", "report:5"). Yellow and pink are the app's
  // papers now, so a player's note on pink becomes lilac.
  `ALTER TABLE map_note ADD COLUMN element TEXT NOT NULL DEFAULT '';
   ALTER TABLE map_stroke ADD COLUMN element TEXT NOT NULL DEFAULT '';
   ALTER TABLE map_stroke ADD COLUMN game_time TEXT NOT NULL DEFAULT '';
   ALTER TABLE map_stroke ADD COLUMN detail TEXT NOT NULL DEFAULT '';
   ALTER TABLE map_string ADD COLUMN element TEXT NOT NULL DEFAULT '';
   ALTER TABLE map_string ADD COLUMN game_time TEXT NOT NULL DEFAULT '';
   ALTER TABLE map_string ADD COLUMN detail TEXT NOT NULL DEFAULT '';
   UPDATE map_note SET paper = 'lilac' WHERE paper IN ('pink', 'yellow') AND pinned_by = 'player';
   CREATE TABLE map_reply (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     target TEXT NOT NULL,
     body TEXT NOT NULL,
     author TEXT NOT NULL DEFAULT '',
     made_by TEXT NOT NULL DEFAULT 'player',
     element TEXT NOT NULL DEFAULT '',
     game_time TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL
   );
   CREATE INDEX map_reply_target ON map_reply (target);
   CREATE TABLE map_link (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     a TEXT NOT NULL,
     b TEXT NOT NULL,
     author TEXT NOT NULL DEFAULT '',
     made_by TEXT NOT NULL DEFAULT 'player',
     created_at TEXT NOT NULL
   )`,
  // 21: the target kind a lead, tasking, call-out or follow-on is about (shared/recipes.ts, mission recipes step 2).
  // Empty on those from before.
  `ALTER TABLE mission_item ADD COLUMN target_kind TEXT`,
  // 22: the stage of the campaign chain a lead or tasking was given in (shared/chain.ts): find, fix or finish. Empty on
  // those from before, and on any given while no chain runs.
  `ALTER TABLE mission_item ADD COLUMN stage TEXT`,
  // 23: the cycle the campaign was in when an AI run was paid for, which the spending limit counts. The run's own cycle is
  // the one it is about: a team's results may be evaluated after another team has moved the campaign on. Empty on those
  // from before, which count for their own.
  `ALTER TABLE ai_run ADD COLUMN billed_cycle INTEGER`,
  // 24: the game time each belief was learned (world.ts `learned`), for those from before it was kept: the clock of the
  // newest mission out by the cycle the belief was added in, or, before the first, the oldest intel report's or the
  // campaign's own.
  `UPDATE world_record SET data = json_set(data, '$.learned', COALESCE(
     (SELECT COALESCE(
        (SELECT MAX(json_extract(m.data, '$.time')) FROM mission m WHERE m.cycle <= e.cycle),
        (SELECT MIN(r.game_time) FROM intel_report r WHERE r.cycle <= e.cycle AND r.game_time <> ''),
        (SELECT MIN(json_extract(m.data, '$.time')) FROM mission m),
        (SELECT c.game_time FROM campaign c))
      FROM event e WHERE e.tbl = 'knowledge' AND e.record_id = world_record.id AND e.kind = 'create' ORDER BY e.id LIMIT 1), ''))
   WHERE tbl = 'knowledge' AND json_extract(data, '$.learned') IS NULL`,
  // 25: The Other Side of an ended campaign (shared/otherSide.ts): the draft the game master works on and the frozen copy
  // released to the players, one row each, as JSON.
  `CREATE TABLE other_side (
     state TEXT PRIMARY KEY CHECK (state IN ('draft', 'released')),
     data TEXT NOT NULL,
     page TEXT NOT NULL DEFAULT ''
   )`
]

function writeAssets(db: DatabaseSync, assets: CampaignAssets, stamp: string): void {
  db.exec('DELETE FROM faction_assets')
  const add = db.prepare('INSERT INTO faction_assets (faction, position, data, updated_at) VALUES (?, ?, ?, ?)')
  assets.forEach((faction, position) => add.run(faction.faction, position, JSON.stringify(faction), stamp))
}

interface CampaignRow {
  id: string
  name: string
  profile_id: string
  aggressor_id: string
  cycle: number
  game_time: string
  created_at: string
  last_opened_at: string
  // Missing in a file from before schema step 11 that is being read without being upgraded.
  kind?: string
}

// Why a save file could not be read, in the user's words.
function whyUnreadable(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith(NO_COPY)) return message
  if (message === NEWER) return 'It was saved by a newer version of the app. Update the app to open it.'
  if (/locked|busy|unable to open/i.test(message)) return 'Another program is using it. Close that program, then come back to this screen.'
  if (/not a database|malformed|disk image/i.test(message)) return 'The file is damaged, or is not a campaign save.'
  return `It could not be read: ${message}`
}

const NEWER = 'This campaign was saved by a newer version of the app.'
const NO_COPY = 'It is from an older version of the app, and no copy of it could be kept before bringing it up to date, so it was left as it is.'

export function schemaVersion(): number {
  return MIGRATIONS.length
}

const migrate = (db: DatabaseSync): void => migrateTo(db, MIGRATIONS, NEWER)

// Read apart from the rest: a file from before the setting table (inspectFile opens one as it is) has not ended.
function endedOf(db: DatabaseSync): Pick<CampaignSummary, 'ended'> {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'setting'").get()) return {}
  const ended = readEnded((db.prepare('SELECT value FROM setting WHERE key = ?').get(ENDED_KEY) as { value: string } | undefined)?.value)
  return ended ? { ended } : {}
}

function readSummary(db: DatabaseSync): CampaignSummary | undefined {
  const row = db.prepare('SELECT * FROM campaign LIMIT 1').get() as CampaignRow | undefined
  if (!row || !isProfileId(row.profile_id) || !isAggressorId(row.aggressor_id)) return undefined
  const maps = (db.prepare('SELECT world_name FROM campaign_map ORDER BY position').all() as { world_name: string }[]).map(
    (m) => m.world_name
  )
  return {
    id: row.id,
    name: row.name,
    profileId: row.profile_id,
    aggressorId: row.aggressor_id,
    maps,
    cycle: row.cycle,
    gameTime: isGameTime(row.game_time) ? row.game_time : startingGameTime(getProfile(row.profile_id).period.start),
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
    ...(row.kind === 'single' ? { kind: 'single' as const } : {}),
    ...endedOf(db)
  }
}

// The user's own keys that a campaign file may hold, never handed over with it: what Player Access kept in each campaign
// before it was the app's (the inbox's key, the Discord webhooks; only the players' debriefs are the campaign's), and
// a single mission's channel.
const SECRETS = "(key LIKE 'players:%' AND key <> 'players:debriefs') OR key = 'single.discord'"

export class CampaignStore {
  private readonly files = new Connections((db, file) => this.upToDate(db, file))

  // `snapshotDir` holds each campaign's snapshots, in a folder named by its ID (snapshots.ts). The app keeps it beside
  // the campaigns folder.
  constructor(
    private readonly dir: string,
    private readonly snapshotDir: string = join(dir, 'snapshots')
  ) {
    mkdirSync(dir, { recursive: true })
  }

  // Brings a file's schema up to date, a copy of it as it was kept first. A file just being made has nothing to keep.
  private upToDate(db: DatabaseSync, file: string): void {
    const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (version > 0 && version < MIGRATIONS.length) {
      try {
        keepCopy(this.snapshotsOf(basename(file, '.sqlite')), file, 'upgrade')
      } catch (e) {
        throw new Error(`${NO_COPY} (${e instanceof Error ? e.message : String(e)})`)
      }
    }
    migrate(db)
  }

  private snapshotsOf(id: string): string {
    return join(this.snapshotDir, id)
  }

  private file(id: string): string {
    if (!isCampaignId(id)) throw new Error(`Invalid campaign ID '${id}'`)
    return join(this.dir, `${id}.sqlite`)
  }

  // Gives fn the campaign file, its schema upgraded first. fn must do its work at once, never wait for anything. A
  // campaign deleted meanwhile (while the AI worked on it) is refused, never made again as an empty file.
  withDb<T>(id: string, fn: (db: DatabaseSync) => T): T {
    const file = this.file(id)
    if (!existsSync(file)) throw new Error('That campaign was not found.')
    return this.files.use(file, fn)
  }

  // Runs a step that writes through several stores so that all of it is kept, or none: none when it throws, or when
  // `keep` says no to what it returned.
  atomic<T>(id: string, fn: () => T, keep?: (result: T) => boolean): T {
    return this.withDb(id, (db) => inTransaction(db, fn, keep))
  }

  // Newest-opened first. A file that can't be read is left out rather than hiding every other campaign; `unreadable`
  // names it.
  list(): CampaignSummary[] {
    return this.scan().campaigns.sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
  }

  // The save files in the folder that `list` had to leave out, and why.
  unreadable(): UnreadableSave[] {
    return this.scan().unreadable
  }

  private scan(): { campaigns: CampaignSummary[]; unreadable: UnreadableSave[] } {
    const campaigns: CampaignSummary[] = []
    const unreadable: UnreadableSave[] = []
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith('.sqlite')) continue
      const id = name.replace(/\.sqlite$/, '')
      const leave = (reason: string) => unreadable.push({ id, file: join(this.dir, name), reason })
      if (!isCampaignId(id)) {
        leave('Its file name is not a campaign ID. To use it, move it out of this folder and bring it in with Import Campaign.')
        continue
      }
      try {
        const summary = this.get(id)
        if (summary) campaigns.push(summary)
        else leave('There is no campaign in it that this version of the app knows.')
      } catch (e) {
        leave(whyUnreadable(e))
      }
    }
    return { campaigns, unreadable }
  }

  get(id: string): CampaignSummary | undefined {
    if (!isCampaignId(id) || !existsSync(this.file(id))) return undefined
    return this.withDb(id, readSummary)
  }

  // Expects input already checked with cleanNewCampaign.
  create(input: NewCampaign, now = new Date()): CampaignSummary {
    const newId = () => makeCampaignId(input.name, () => randomInt(0, 1_000_000) / 1_000_000)
    let id = newId()
    while (existsSync(this.file(id))) id = newId()
    const stamp = now.toISOString()
    this.files.use(this.file(id), (db) =>
      inTransaction(db, () => {
        db.prepare(
          'INSERT INTO campaign (id, name, profile_id, aggressor_id, cycle, game_time, created_at, last_opened_at, kind) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)'
        ).run(id, input.name, input.profileId, input.aggressorId, input.gameTime ?? startingGameTime(getProfile(input.profileId).period.start), stamp, stamp, input.kind ?? 'campaign')
        const addMap = db.prepare('INSERT INTO campaign_map (world_name, position) VALUES (?, ?)')
        input.maps.forEach((map, position) => addMap.run(map, position))
        writeAssets(db, input.assets ?? startingCampaignAssets(input.aggressorId), stamp)
      })
    )
    return this.get(id)!
  }

  // The campaign's enemy assets. undefined when there is no such campaign.
  assets(id: string): CampaignAssets | undefined {
    const campaign = this.get(id)
    if (!campaign) return undefined
    const rows = this.withDb(id, (db) => db.prepare('SELECT data FROM faction_assets ORDER BY position').all() as { data: string }[])
    const stored = cleanCampaignAssets(rows.map((r) => JSON.parse(r.data) as unknown), campaign.aggressorId)
    return 'assets' in stored ? stored.assets : startingCampaignAssets(campaign.aggressorId)
  }

  // Expects assets already checked with cleanCampaignAssets.
  setAssets(id: string, assets: CampaignAssets, now = new Date()): CampaignAssets | undefined {
    if (!this.get(id)) return undefined
    this.withDb(id, (db) => inTransaction(db, () => writeAssets(db, assets, now.toISOString())))
    return this.assets(id)
  }

  // The campaign's file, for copying it or removing it (the caller moves it to the Recycle Bin rather than erasing it),
  // so it is let go of first. undefined when there is no such campaign.
  fileFor(id: string): string | undefined {
    if (!isCampaignId(id)) return undefined
    const file = this.file(id)
    this.files.release(file)
    return existsSync(file) ? file : undefined
  }

  // Handing a campaign to someone else. The whole campaign is its one file, so a copy of the file is the campaign:
  // its world, missions, history and passwords. The API key and the map library are not in it, and the copy leaves out
  // the keys an older campaign may still hold (SECRETS).
  exportTo(id: string, target: string): void {
    const file = this.fileFor(id)
    if (!file) throw new Error(`Campaign ${id} was not found.`)
    if (resolve(target).toLowerCase() === resolve(file).toLowerCase()) throw new Error('That is the campaign\'s own save file. Choose another place.')
    copyFileSync(file, target)
    try {
      const copy = new DatabaseSync(target)
      try {
        copy.exec(`DELETE FROM setting WHERE ${SECRETS}`)
        // Written anew, so nothing deleted, now or in the campaign's life, is left in the file's unused pages.
        copy.exec('VACUUM')
      } finally {
        copy.close()
      }
    } catch (e) {
      rmSync(target, { force: true })
      throw e
    }
  }

  // Reads a campaign file from anywhere without changing it. `here` says a campaign with that ID is already in
  // this app's folder.
  inspectFile(path: string): { campaign: CampaignSummary; here: boolean } | { problem: string } {
    let db: DatabaseSync | undefined
    try {
      db = new DatabaseSync(path, { readOnly: true })
      const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
      if (version > MIGRATIONS.length) return { problem: 'That campaign was saved by a newer version of the app. Update the app, then import it.' }
      const campaign = readSummary(db)
      if (!campaign || !isCampaignId(campaign.id)) return { problem: 'That file is not a campaign this app can read.' }
      if (resolve(path).toLowerCase() === resolve(this.file(campaign.id)).toLowerCase()) return { problem: 'That file is already this app\'s own save of the campaign.' }
      return { campaign, here: existsSync(this.file(campaign.id)) }
    } catch {
      return { problem: 'That file is not a campaign save.' }
    } finally {
      db?.close()
    }
  }

  // Copies a campaign file checked with inspectFile into this app's folder. It refuses to write over a campaign
  // that is already here: the caller moves that one out of the way first.
  importFrom(path: string): CampaignSummary {
    const checked = this.inspectFile(path)
    if ('problem' in checked) throw new Error(checked.problem)
    copyFileSync(path, this.file(checked.campaign.id), constants.COPYFILE_EXCL)
    // The enemy's side, released or not where the file comes from, is locked here until it is released here.
    this.withDb(checked.campaign.id, lockOtherSide)
    return this.get(checked.campaign.id)!
  }

  // The snapshots the app has kept of a campaign that can be put back, newest first. One that cannot be read, or is of
  // another campaign, is left out.
  snapshots(id: string): CampaignSnapshot[] {
    if (!isCampaignId(id)) return []
    const folder = this.snapshotsOf(id)
    return snapshotFiles(folder)
      .flatMap((s) => {
        const checked = this.inspectFile(join(folder, s.name))
        return 'problem' in checked || checked.campaign.id !== id ? [] : [{ ...s, cycle: checked.campaign.cycle, gameTime: checked.campaign.gameTime }]
      })
      .sort((a, b) => b.at.localeCompare(a.at))
  }

  // Keeps a snapshot of the campaign as it stands, before it is ended. Throws when it could not be made whole.
  keepBeforeEnding(id: string, now = new Date()): void {
    const file = this.fileFor(id)
    if (!file) throw new Error('That campaign was not found.')
    keepCopy(this.snapshotsOf(id), file, 'end', now)
  }

  // Puts a campaign back as it was in one of its snapshots. The campaign as it stands now is kept as a snapshot first,
  // so this can be undone, and nothing here is changed until the copy that takes its place is whole. Its passwords stay
  // those it has now: going back is no way round one set since. The enemy's side always comes back locked, even from a
  // snapshot taken while it was released. Works for a campaign whose own file is damaged.
  restoreSnapshot(id: string, name: string, now = new Date()): CampaignSummary {
    const file = this.file(id)
    const folder = this.snapshotsOf(id)
    if (!snapshotFiles(folder).some((s) => s.name === name)) throw new Error('That snapshot is not there any more.')
    const from = join(folder, name)
    const checked = this.inspectFile(from)
    if ('problem' in checked) throw new Error(checked.problem)
    if (checked.campaign.id !== id) throw new Error('That snapshot is of another campaign.')
    const passwords = this.passwords(id)
    this.files.release(file)
    const part = `${file}.restoring`
    try {
      copyFileSync(from, part)
      const db = new DatabaseSync(part)
      try {
        migrate(db)
        lockOtherSide(db)
        if (passwords) {
          db.exec("DELETE FROM setting WHERE key LIKE 'access:%'")
          const keep = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)')
          for (const p of passwords) keep.run(p.key, p.value)
        }
      } finally {
        db.close()
      }
      if (existsSync(file)) keepCopy(folder, file, 'restore', now)
      renameSync(part, file)
    } catch (e) {
      rmSync(part, { force: true })
      throw e
    }
    // What a damaged file may have left beside it belongs to that file, not to this one.
    for (const left of ['-journal', '-wal', '-shm']) rmSync(`${file}${left}`, { force: true })
    return this.get(id)!
  }

  // The passwords a campaign has now, or undefined when its file cannot be read.
  private passwords(id: string): { key: string; value: string }[] | undefined {
    try {
      return this.withDb(id, (db) => db.prepare("SELECT key, value FROM setting WHERE key LIKE 'access:%'").all() as { key: string; value: string }[])
    } catch {
      return undefined
    }
  }

  markOpened(id: string, now = new Date()): CampaignSummary | undefined {
    if (!this.get(id)) return undefined
    this.withDb(id, (db) => db.prepare('UPDATE campaign SET last_opened_at = ?').run(now.toISOString()))
    return this.get(id)
  }
}
