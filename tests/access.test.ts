import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccessService } from '../src/main/access'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { cleanPassword } from '../src/shared/access'

let dir: string
let store: CampaignStore
let access: AccessService
let id: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rwbm-access-'))
  store = new CampaignStore(join(dir, 'campaigns'))
  access = new AccessService(store)
  id = store.create({ name: 'Recondo', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

// Sets both passwords the way the owner would: in Dev mode.
const lockBoth = () => {
  expect(access.enter(id, 'dev', '').ok).toBe(true)
  expect(access.setPassword(id, 'dev', 'white-cell').ok).toBe(true)
  expect(access.setPassword(id, 'player', 'recon-team').ok).toBe(true)
  access.leave(id)
}

describe('campaign passwords', () => {
  it('opens either mode freely while no password is set', () => {
    expect(access.access(id)).toEqual({ dev: false, player: false })
    expect(access.enter(id, 'player', '')).toMatchObject({ ok: true, mode: 'player' })
    expect(access.enter(id, 'dev', undefined)).toMatchObject({ ok: true, mode: 'dev' })
  })

  it('asks for the password of a locked mode and refuses a wrong one', () => {
    lockBoth()
    expect(access.access(id)).toEqual({ dev: true, player: true })
    expect(access.enter(id, 'dev', '')).toMatchObject({ ok: false, needsPassword: true })
    expect(access.enter(id, 'dev', 'recon-team')).toMatchObject({ ok: false, needsPassword: true })
    expect(access.enter(id, 'player', 'nope')).toMatchObject({ ok: false, needsPassword: true })
    expect(access.modeOf(id)).toBeUndefined()
    expect(access.enter(id, 'player', 'recon-team')).toMatchObject({ ok: true, mode: 'player' })
    expect(access.enter(id, 'dev', 'white-cell')).toMatchObject({ ok: true, mode: 'dev' })
  })

  it('lets the Dev mode password open Player mode, and Dev mode step down without one', () => {
    lockBoth()
    expect(access.enter(id, 'player', 'white-cell').ok).toBe(true)
    access.leave(id)
    expect(access.enter(id, 'dev', 'white-cell').ok).toBe(true)
    expect(access.enter(id, 'player', '').ok).toBe(true)
    // Having stepped down, going back up takes the password again.
    expect(access.enter(id, 'dev', '').ok).toBe(false)
  })

  it('changes passwords only in Dev mode', () => {
    lockBoth()
    expect(access.setPassword(id, 'dev', 'mine-now')).toMatchObject({ ok: false })
    access.enter(id, 'player', 'recon-team')
    expect(access.setPassword(id, 'dev', null)).toMatchObject({ ok: false })
    expect(access.setPassword(id, 'player', 'mine-now')).toMatchObject({ ok: false })
    access.enter(id, 'dev', 'white-cell')
    expect(access.setPassword(id, 'player', null)).toMatchObject({ ok: true, access: { dev: true, player: false } })
    expect(access.setPassword(id, 'dev', 'abc')).toMatchObject({ ok: false })
  })

  it('keeps a salted hash in the campaign file, never the password', () => {
    lockBoth()
    const rows = store.withDb(id, (db) => db.prepare("SELECT key, value FROM setting WHERE key LIKE 'access:%' ORDER BY key").all() as { key: string; value: string }[])
    expect(rows.map((r) => r.key)).toEqual(['access:dev', 'access:player'])
    for (const row of rows) {
      expect(row.value).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/)
      expect(row.value).not.toContain('white-cell')
    }
  })

  it('takes a password as typed and holds it to a length', () => {
    expect(cleanPassword(' abcd ')).toEqual({ password: ' abcd ' })
    expect(cleanPassword('abc')).toHaveProperty('problem')
    expect(cleanPassword('x'.repeat(101))).toHaveProperty('problem')
    expect(cleanPassword(1234)).toHaveProperty('problem')
  })
})

describe('handing a campaign to someone else', () => {
  it('carries the campaign and its passwords in one file', () => {
    lockBoth()
    const sent = join(dir, 'sent.sqlite')
    store.exportTo(id, sent)

    const theirs = new CampaignStore(join(dir, 'theirs'))
    const checked = theirs.inspectFile(sent)
    expect(checked).toMatchObject({ campaign: { id, name: 'Recondo' }, here: false })
    expect(theirs.importFrom(sent).id).toBe(id)
    expect(theirs.list().map((c) => c.id)).toEqual([id])

    const theirAccess = new AccessService(theirs)
    expect(theirAccess.enter(id, 'dev', '').ok).toBe(false)
    expect(theirAccess.enter(id, 'player', 'recon-team').ok).toBe(true)
  })

  it('says when the campaign is already here and never writes over it', () => {
    const sent = join(dir, 'sent.sqlite')
    store.exportTo(id, sent)
    expect(store.inspectFile(sent)).toMatchObject({ here: true })
    expect(() => store.importFrom(sent)).toThrow()
    expect(store.inspectFile(store.fileFor(id)!)).toHaveProperty('problem')
    expect(() => store.exportTo(id, store.fileFor(id)!)).toThrow()
  })

  it('refuses a file that is not a campaign, or is from a newer version', () => {
    const text = join(dir, 'notes.sqlite')
    writeFileSync(text, 'not a database')
    expect(store.inspectFile(text)).toHaveProperty('problem')

    const empty = join(dir, 'empty.sqlite')
    new DatabaseSync(empty).close()
    expect(store.inspectFile(empty)).toHaveProperty('problem')

    const newer = join(dir, 'newer.sqlite')
    store.exportTo(id, newer)
    const db = new DatabaseSync(newer)
    db.exec('PRAGMA user_version = 999')
    db.close()
    expect(store.inspectFile(newer)).toMatchObject({ problem: expect.stringContaining('newer version') })
  })
})
