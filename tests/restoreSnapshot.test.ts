import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccessService } from '../src/main/access'
import { registerSnapshotIpc } from '../src/main/ipc'
import { missionIo } from '../src/main/missions'
import { CampaignStore, schemaVersion } from '../src/main/storage/campaignStore'
import { COPIES_KEPT } from '../src/main/storage/snapshots'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, dialog: {}, shell: {}, ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn) } }))

let dir: string
let store: CampaignStore
let id: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rwbm-restore-'))
  store = new CampaignStore(join(dir, 'campaigns'), join(dir, 'snapshots'))
  id = make('Game Warden')
})
afterEach(async () => {
  await Promise.resolve()
  rmSync(dir, { recursive: true, force: true })
})
const make = (name: string) => store.create({ name, profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
const file = () => join(dir, 'campaigns', `${id}.sqlite`)
const folder = () => join(dir, 'snapshots', id)
const cycle = (n: number) => store.withDb(id, (db) => db.prepare('UPDATE campaign SET cycle = ?').run(n))
const snapshot = (label: string) => missionIo(join(dir, 'snapshots')).snapshot(store.fileFor(id)!, label)
const names = () => store.snapshots(id).map((s) => s.name)

describe('restoring a snapshot', () => {
  it('puts the campaign back, and can itself be undone', () => {
    cycle(3)
    snapshot('cycle-3-before-issue')
    cycle(5)
    expect(store.snapshots(id)).toMatchObject([{ name: 'cycle-3-before-issue.sqlite', why: 'issue', cycle: 3 }])
    expect(store.restoreSnapshot(id, 'cycle-3-before-issue.sqlite')).toMatchObject({ id, cycle: 3 })
    expect(store.get(id)).toMatchObject({ cycle: 3 })
    const back = store.snapshots(id).find((s) => s.why === 'restore')!
    expect(back.cycle).toBe(5)
    store.restoreSnapshot(id, back.name)
    expect(store.get(id)).toMatchObject({ cycle: 5 })
    expect(readdirSync(join(dir, 'campaigns'))).toEqual([`${id}.sqlite`])
  })

  it('works when the campaign’s own file is damaged, and keeps the damaged file', async () => {
    cycle(4)
    snapshot('cycle-4-before-debrief')
    await Promise.resolve()
    writeFileSync(file(), 'not a database at all, but text long enough to be read as one'.repeat(20))
    expect(store.unreadable().map((u) => u.id)).toEqual([id])
    expect(names()).toEqual(['cycle-4-before-debrief.sqlite'])
    expect(store.restoreSnapshot(id, 'cycle-4-before-debrief.sqlite')).toMatchObject({ cycle: 4 })
    expect(store.unreadable()).toEqual([])
    expect(readdirSync(folder()).some((n) => n.startsWith('before-restore-'))).toBe(true)
  })

  it('keeps the passwords the campaign has now', () => {
    snapshot('cycle-0-before-issue')
    const access = new AccessService(store)
    access.enter(id, 'dev', '')
    expect(access.setPassword(id, 'dev', 'secret')).toMatchObject({ ok: true })
    store.restoreSnapshot(id, 'cycle-0-before-issue.sqlite')
    access.leave(id)
    expect(access.enter(id, 'dev', '')).toMatchObject({ ok: false })
    expect(access.enter(id, 'dev', 'secret')).toMatchObject({ ok: true })
  })

  it('takes only the app’s own snapshots of that campaign', () => {
    cycle(2)
    snapshot('cycle-2-before-issue')
    const other = make('Other')
    copyFileSync(store.fileFor(other)!, join(folder(), 'cycle-9-before-issue.sqlite'))
    writeFileSync(join(folder(), 'cycle-8-before-issue.sqlite'), 'damaged')
    copyFileSync(store.fileFor(id)!, join(folder(), 'my own copy.sqlite'))
    expect(names()).toEqual(['cycle-2-before-issue.sqlite'])
    for (const name of ['cycle-9-before-issue.sqlite', 'cycle-8-before-issue.sqlite', 'my own copy.sqlite', `../../campaigns/${other}.sqlite`, 'gone.sqlite']) expect(() => store.restoreSnapshot(id, name)).toThrow()
    expect(store.get(id)).toMatchObject({ name: 'Game Warden', cycle: 2 })
    expect(readdirSync(join(dir, 'campaigns')).filter((n) => !n.endsWith('.sqlite'))).toEqual([])
  })

  it('changes nothing when the campaign as it stands cannot be kept', () => {
    cycle(2)
    snapshot('cycle-2-before-issue')
    cycle(6)
    const now = new Date()
    // The place its copy would go is taken.
    mkdirSync(join(folder(), `before-restore-${now.toISOString().replace(/[-:.]/g, '')}.sqlite.part`))
    expect(() => store.restoreSnapshot(id, 'cycle-2-before-issue.sqlite', now)).toThrow()
    expect(store.get(id)).toMatchObject({ cycle: 6 })
    expect(existsSync(`${file()}.restoring`)).toBe(false)
  })

  it('waits while the AI works on the campaign, and asks for the password again afterwards', () => {
    cycle(2)
    snapshot('cycle-2-before-issue')
    cycle(3)
    let working = true
    const left: unknown[] = []
    registerSnapshotIpc(store, { leave: (c: unknown) => left.push(c) } as unknown as AccessService, () => working)
    const restore = (name: unknown) => handlers.get('campaigns:restore')!({}, id, name)
    expect(handlers.get('campaigns:snapshots')!({}, id)).toHaveLength(1)
    expect(restore('cycle-2-before-issue.sqlite')).toMatchObject({ ok: false, message: expect.stringContaining('AI is working') })
    working = false
    expect(restore(7)).toMatchObject({ ok: false })
    expect(restore('gone.sqlite')).toMatchObject({ ok: false, message: expect.stringContaining('not there any more') })
    expect(left).toEqual([])
    expect(restore('cycle-2-before-issue.sqlite')).toMatchObject({ ok: true, campaignId: id })
    expect(left).toEqual([id])
  })
})

describe('bringing an older campaign file up to date', () => {
  // A campaign as an older version of the app left it: one step short.
  const older = async () => {
    store.withDb(id, (db) => db.exec(`PRAGMA user_version = ${schemaVersion() - 1}`))
    await Promise.resolve()
  }

  it('keeps a copy of it as it was first', async () => {
    cycle(7)
    expect(existsSync(folder())).toBe(false)
    await older()
    // The step has been had already, so running it again fails here: the copy is there all the same.
    try {
      store.get(id)
    } catch {
      // Expected for a step that cannot be run twice.
    }
    const [copy] = readdirSync(folder())
    expect(copy).toMatch(/^before-upgrade-.*\.sqlite$/)
    const db = new DatabaseSync(join(folder(), copy!), { readOnly: true })
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: schemaVersion() - 1 })
    expect(db.prepare('SELECT cycle FROM campaign').get()).toEqual({ cycle: 7 })
    db.close()
  })

  it('leaves the file as it was when no copy can be kept, and says so', async () => {
    writeFileSync(join(dir, 'snapshots'), 'a file where the folder should be')
    await older()
    expect(store.list()).toEqual([])
    expect(store.unreadable()[0]!.reason).toContain('no copy of it could be kept')
    await Promise.resolve()
    const db = new DatabaseSync(file(), { readOnly: true })
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: schemaVersion() - 1 })
    db.close()
  })

  it('makes no copy of a new campaign, and keeps only the newest few of each kind', () => {
    expect(existsSync(folder())).toBe(false)
    snapshot('cycle-0-before-issue')
    for (let n = 0; n < COPIES_KEPT + 2; n++) store.restoreSnapshot(id, 'cycle-0-before-issue.sqlite', new Date(Date.UTC(2026, 0, 1, 0, 0, n)))
    const kept = readdirSync(folder()).filter((x) => x.startsWith('before-restore-'))
    expect(kept).toHaveLength(COPIES_KEPT)
    expect(kept.at(-1)).toContain(`T00000${COPIES_KEPT + 1}000Z`)
    expect(readdirSync(folder())).toContain('cycle-0-before-issue.sqlite')
  })
})
