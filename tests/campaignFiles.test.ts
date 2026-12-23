import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { insideRw2, missionIo } from '../src/main/missions'
import { startFailed } from '../src/main/startFailure'
import { CampaignStore, schemaVersion } from '../src/main/storage/campaignStore'

let dir: string
let store: CampaignStore
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rwbm-files-'))
  store = new CampaignStore(join(dir, 'campaigns'))
})
afterEach(async () => {
  await Promise.resolve()
  rmSync(dir, { recursive: true, force: true })
})
const create = (name: string) => store.create({ name, profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] })

describe('a save file that cannot be shown', () => {
  it('is named with the reason, and hides no other campaign', async () => {
    const good = create('Good')
    const newer = create('Newer')
    const empty = create('Empty')
    store.withDb(newer.id, (db) => db.exec(`PRAGMA user_version = ${schemaVersion() + 1}`))
    store.withDb(empty.id, (db) => db.exec('DELETE FROM campaign'))
    await Promise.resolve()
    writeFileSync(join(dir, 'campaigns', 'RW_DAMAGED_AB12.sqlite'), 'this is not a database, only some text long enough to be read as one'.repeat(20))
    writeFileSync(join(dir, 'campaigns', 'my copy of it.sqlite'), '')
    writeFileSync(join(dir, 'campaigns', 'notes.txt'), '')
    expect(store.list().map((c) => c.id)).toEqual([good.id])
    const reasons = Object.fromEntries(store.unreadable().map((u) => [u.id, u.reason]))
    expect(reasons).toEqual({
      [newer.id]: expect.stringContaining('newer version of the app'),
      [empty.id]: expect.stringContaining('no campaign in it'),
      RW_DAMAGED_AB12: expect.stringContaining('damaged'),
      'my copy of it': expect.stringContaining('Import Campaign')
    })
    expect(store.unreadable()[0]!.file).toContain(join(dir, 'campaigns'))
  })

  it('is said to be in use when another program holds it', async () => {
    const held = create('Held')
    await Promise.resolve()
    const other = new DatabaseSync(join(dir, 'campaigns', `${held.id}.sqlite`))
    try {
      other.exec('BEGIN EXCLUSIVE')
      expect(store.list()).toEqual([])
      expect(store.unreadable()).toEqual([expect.objectContaining({ id: held.id, reason: expect.stringContaining('Another program') })])
    } finally {
      other.close()
    }
    expect(store.unreadable()).toEqual([])
  })
})

describe('a copy to hand over', () => {
  it('leaves out the inbox key and the webhooks an older campaign holds, and keeps the rest', async () => {
    const { id } = create('Handed over')
    const put = (key: string, value: string) => store.withDb(id, (db) => db.prepare('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)').run(key, value))
    put('players:inbox', JSON.stringify({ url: 'https://x.workers.dev', key: 'SECRET-INBOX-KEY' }))
    put('players:discord', JSON.stringify({ webhooks: { 1: 'https://discord.com/api/webhooks/1/SECRET-HOOK' } }))
    put('single.discord', 'https://discord.com/api/webhooks/2/SECRET-HOOK')
    // One replaced earlier: SQLite leaves such words in the file until it is written anew.
    put('players:repo', `SECRET-OLD ${'x'.repeat(9000)}`)
    store.withDb(id, (db) => db.exec("DELETE FROM setting WHERE key = 'players:repo'"))
    put('players:debriefs', '{"1":[]}')
    put('workingTeam', '1')
    await Promise.resolve()
    const target = join(dir, 'copy.sqlite')
    store.exportTo(id, target)
    expect(readFileSync(target).toString('latin1')).not.toContain('SECRET')
    const copy = new DatabaseSync(target, { readOnly: true })
    const keys = (copy.prepare('SELECT key FROM setting ORDER BY key').all() as { key: string }[]).map((r) => r.key)
    copy.close()
    expect(keys).toEqual(expect.arrayContaining(['players:debriefs', 'workingTeam']))
    expect(keys.filter((k) => k.startsWith('players:') || k.startsWith('single.'))).toEqual(['players:debriefs'])
    // The campaign here still has its own, and the copy comes in elsewhere.
    expect(store.withDb(id, (db) => db.prepare("SELECT value FROM setting WHERE key = 'players:inbox'").get())).toBeDefined()
    expect(new CampaignStore(join(dir, 'elsewhere')).importFrom(target)).toMatchObject({ id, name: 'Handed over' })
  })
})

describe('the RW_2 mod', () => {
  it('is never written to, by its own name or through a folder that leads to it', () => {
    const mod = join(dir, 'RW_2')
    const mission = join(mod, 'examples', 'demo.rtbf_tien_giang')
    mkdirSync(mission, { recursive: true })
    writeFileSync(join(mission, 'mission.sqm'), '')
    // A junction needs no rights on Windows; elsewhere this makes a link.
    symlinkSync(mod, join(dir, 'My Missions'), 'junction')
    const through = join(dir, 'My Missions', 'examples', 'demo.rtbf_tien_giang')
    expect(insideRw2(join(mission, 'rw_import.txt'))).toBe(true)
    expect(insideRw2(through)).toBe(true)
    // A file, and a folder, not there yet.
    expect(insideRw2(join(through, 'new', 'copy.sqlite'))).toBe(true)
    const io = missionIo(join(dir, 'snapshots'))
    expect(io.folderProblem(through)).toContain('inside the RW_2 mod')
    expect(io.fileProblem(join(through, 'rw_import.txt'))).toContain('inside the RW_2 mod')
    const mine = join(dir, 'missions', 'mine.rtbf_tien_giang')
    mkdirSync(mine, { recursive: true })
    writeFileSync(join(mine, 'mission.sqm'), '')
    expect(io.folderProblem(mine)).toBeUndefined()
    expect(insideRw2(join(mine, 'rw_import.txt'))).toBe(false)
  })
})

describe('an app that cannot start', () => {
  it('says why and lets go, and shows nothing on the hourly run', () => {
    const show = vi.fn()
    const exit = vi.fn()
    startFailed(new Error('EPERM: the folder cannot be made'), false, 'C:\\data', { show, exit })
    expect(show).toHaveBeenCalledWith(expect.stringContaining('could not start'), expect.stringMatching(/EPERM[\s\S]*C:\\data/))
    expect(exit).toHaveBeenCalledWith(1)
    show.mockClear()
    startFailed('x', true, 'C:\\data', { show, exit })
    expect(show).not.toHaveBeenCalled()
    // Even if the message cannot be shown.
    expect(() => startFailed('x', false, 'C:\\data', { show: () => { throw new Error('no screen') }, exit })).toThrow()
    expect(exit).toHaveBeenCalledTimes(3)
  })
})
