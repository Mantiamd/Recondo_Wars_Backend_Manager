import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Connections, inTransaction } from '../src/main/storage/connections'
import { aiHarness } from './aiHarness'

let h: Awaited<ReturnType<typeof aiHarness>>
beforeAll(async () => {
  h = await aiHarness()
})
afterAll(() => h.dispose())

function outWithACasualty() {
  const c = h.campaign({})
  const alpha = c.team('Alpha')
  const doc = c.person('Doc', alpha)
  c.missions.setWorkingTeam(c.id, alpha)
  c.missions.saveDraft(c.id, { ...c.missions.view(c.id)!.mission, title: 'One', instructions: [c.objective('Watch the trail')] })
  c.missions.setParty(c.id, alpha, [doc])
  expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
  const status = () => c.world.state(c.id)!.person.find((p) => p.id === doc)!.values.status
  return { ...c, doc, status }
}
const debrief = (doc: number, entities: unknown[] = []) => ({ notes: 'Contact.', hours: 12, people: [{ id: doc, status: 'KIA' }], entities })

describe('closing a mission', () => {
  it('keeps nothing when one part is refused, so it can be put right and closed again', () => {
    const c = outWithACasualty()
    const events = c.world.events(c.id).length
    expect(c.missions.close(c.id, debrief(c.doc, [{ id: 999, status: 'destroyed' }]))).toMatchObject({ ok: false })
    expect(c.status()).toBe('active')
    expect(c.missions.view(c.id)!.mission.status).toBe('issued')
    expect(c.world.events(c.id)).toHaveLength(events)
    expect(c.missions.close(c.id, debrief(c.doc))).toMatchObject({ ok: true })
    expect(c.status()).toBe('KIA')
    expect(c.world.events(c.id).filter((e) => e.table === 'person' && e.recordId === c.doc && e.kind === 'update')).toHaveLength(1)
  })

  it('keeps nothing when it breaks off near the end', () => {
    const c = outWithACasualty()
    const note = vi.spyOn(c.world, 'note').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(c.missions.close(c.id, debrief(c.doc))).toMatchObject({ ok: false, message: 'Nothing was changed: disk full' })
    note.mockRestore()
    expect(c.status()).toBe('active')
    expect(c.missions.view(c.id)!.mission.status).toBe('issued')
  })
})

describe('the campaign file', () => {
  it('is let go of as soon as the work is done', async () => {
    const c = h.campaign({})
    c.missions.view(c.id)
    await Promise.resolve()
    const file = c.campaigns.fileFor(c.id)!
    rmSync(file)
    expect(existsSync(file)).toBe(false)
  })

  it('is not made again, empty, for a campaign deleted while the AI worked on it', () => {
    const c = h.campaign({})
    const file = c.campaigns.fileFor(c.id)!
    rmSync(file)
    expect(() => c.campaigns.withDb(c.id, () => undefined)).toThrow('That campaign was not found.')
    expect(existsSync(file)).toBe(false)
  })
})

describe('one connection, shared', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rwbm-db-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const fresh = (name: string) => {
    const file = join(dir, name)
    let opened = 0
    const connections = new Connections((db) => {
      opened++
      db.exec('CREATE TABLE IF NOT EXISTS t (n INTEGER)')
    })
    const all = () => connections.use(file, (db) => (db.prepare('SELECT n FROM t ORDER BY n').all() as { n: number }[]).map((r) => r.n))
    const add = (db: DatabaseSync, n: number) => db.prepare('INSERT INTO t VALUES (?)').run(n)
    return { file, connections, all, add, opened: () => opened }
  }

  it('is the same one all through a piece of work, and closed after it', async () => {
    const f = fresh('a.sqlite')
    const first = f.connections.use(f.file, (db) => f.connections.use(f.file, (inner) => (expect(inner).toBe(db), db)))
    expect(f.connections.use(f.file, (db) => db)).toBe(first)
    await Promise.resolve()
    expect(first.isOpen).toBe(false)
    expect(f.all()).toEqual([])
  })

  it('an inner step refused leaves the outer one’s work; an outer one refused leaves nothing', () => {
    const f = fresh('b.sqlite')
    f.connections.use(f.file, (db) =>
      inTransaction(db, () => {
        f.add(db, 1)
        inTransaction(db, () => f.add(db, 2), () => false)
        expect(() => inTransaction(db, () => { f.add(db, 3); throw new Error('no') })).toThrow('no')
        inTransaction(db, () => f.add(db, 4))
      })
    )
    expect(f.all()).toEqual([1, 4])
    f.connections.use(f.file, (db) => inTransaction(db, () => inTransaction(db, () => f.add(db, 5)), () => false))
    expect(f.all()).toEqual([1, 4])
  })

  it('nothing half written is left behind for the next to use it', () => {
    const f = fresh('c.sqlite')
    expect(() => f.connections.use(f.file, (db) => { db.exec('BEGIN'); f.add(db, 1); throw new Error('broke off') })).toThrow('broke off')
    expect(f.all()).toEqual([])
  })
})
