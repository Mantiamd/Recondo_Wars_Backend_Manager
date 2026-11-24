import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { PlayerAccessService } from '../src/main/playerAccess'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { SCREENS } from '../src/renderer/navigation'
import type { TeamBoard } from '../src/shared/board'
import { deriveKeys, INDEX_FILE, newCode, newSalt, normalizeCode, openSite, sealSite, type SiteIndex } from '../src/shared/boardCrypto'

// Few rounds keep the tests quick; the app uses DEFAULT_ITERATIONS.
const ROUNDS = 1000
const stamp = { version: 1, publishedAt: '2026-11-24T18:30:00.000Z' }

const boardFor = (id: number, name: string): TeamBoard => ({
  format: 1,
  ...stamp,
  campaign: { name: 'Game Warden', profile: 'SEAL Teams' },
  team: { id, name },
  gameTime: '1968-03-01T06:00',
  roster: [{ rank: 'PO2', name: `${name} man`, role: '', status: 'active' }],
  items: [],
  reports: [],
  spotReports: [],
  map: { maps: [], notes: [], sheets: [], strokes: [], strings: [] },
  journal: { entries: [] }
})

const reader = (files: Record<string, string>) => async (path: string) => files[path]

describe('player codes', () => {
  it('are 12 letters and digits in three groups, read however they are typed', () => {
    const code = newCode()
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/)
    expect(normalizeCode(code)).toBe(code.replace(/-/g, ''))
    expect(normalizeCode(' k7qm 4xzp-9trb ')).toBe('K7QM4XZP9TRB')
    // O is read as zero, I and L as one.
    expect(normalizeCode('O0IL-0000-0000')).toBe('001100000000')
    expect(normalizeCode('K7QM-4XZP')).toBeUndefined()
    expect(normalizeCode('K7QM-4XZP-9TRU')).toBeUndefined()
    expect(normalizeCode(42)).toBeUndefined()
    expect(new Set(Array.from({ length: 50 }, newCode)).size).toBe(50)
  })

  it('give the same keys every time, and different codes different keys', async () => {
    const salt = newSalt()
    const a = await deriveKeys('K7QM-4XZP-9TRB', salt, ROUNDS)
    expect(await deriveKeys('k7qm4xzp9trb', salt, ROUNDS)).toEqual(a)
    const b = await deriveKeys('K7QM-4XZP-9TRC', salt, ROUNDS)
    expect(b.lookup).not.toBe(a.lookup)
    expect(b.wrapKey).not.toBe(a.wrapKey)
    expect(a.signKey).not.toBe(a.wrapKey)
    // Another campaign's salt gives other keys for the same code.
    expect((await deriveKeys('K7QM-4XZP-9TRB', newSalt(), ROUNDS)).lookup).not.toBe(a.lookup)
  })
})

describe('the encrypted site', () => {
  const salt = newSalt()
  const options = { salt, iterations: ROUNDS, ...stamp }

  it('opens each team’s board with that team’s codes only', async () => {
    const [alpha1, alpha2, bravo] = ['AAAA-AAAA-AAA1', 'AAAA-AAAA-AAA2', 'BBBB-BBBB-BBB1']
    const players = [
      { team: 1, keys: await deriveKeys(alpha1, salt, ROUNDS) },
      { team: 1, keys: await deriveKeys(alpha2, salt, ROUNDS) },
      { team: 2, keys: await deriveKeys(bravo, salt, ROUNDS) }
    ]
    const site = await sealSite([boardFor(1, 'Alpha Squad'), boardFor(2, 'Bravo Squad')], players, options)
    expect(site).toMatchObject({ boards: 2, players: 3 })
    expect(Object.keys(site.files).filter((f) => f.startsWith('boards/'))).toHaveLength(2)

    for (const code of [alpha1, alpha2]) expect(await openSite(code, reader(site.files))).toMatchObject({ ok: true, board: { team: { name: 'Alpha Squad' } }, version: 1 })
    expect(await openSite(bravo, reader(site.files))).toMatchObject({ ok: true, board: { team: { name: 'Bravo Squad' } } })
    expect(await openSite('CCCC-CCCC-CCC1', reader(site.files))).toEqual({ ok: false, message: expect.stringContaining('does not open any board') })
    expect(await openSite('short', reader(site.files))).toEqual({ ok: false, message: expect.stringContaining('12 letters') })
    expect(await openSite(alpha1, reader({}))).toEqual({ ok: false, message: 'Nothing has been published yet.' })
  })

  it('shows nothing in the clear: no names, no codes, no keys, no teams', async () => {
    const code = 'AAAA-AAAA-AAA1'
    const keys = await deriveKeys(code, salt, ROUNDS)
    const site = await sealSite([boardFor(1, 'Alpha Squad')], [{ team: 1, keys }], options)
    const everything = Object.values(site.files).join('\n')
    for (const word of ['Alpha', 'Game Warden', 'SEAL', code, code.replace(/-/g, ''), keys.wrapKey, keys.signKey, '"team"']) expect(everything).not.toContain(word)
    const index = JSON.parse(site.files[INDEX_FILE]!) as SiteIndex
    expect(Object.keys(index.entries[0]!).sort()).toEqual(['data', 'id', 'iv'])
  })

  it('leaves out a board nobody can open, and refuses a board that was changed', async () => {
    const code = 'AAAA-AAAA-AAA1'
    const site = await sealSite([boardFor(1, 'Alpha Squad'), boardFor(2, 'Bravo Squad')], [{ team: 1, keys: await deriveKeys(code, salt, ROUNDS) }], options)
    expect(site.boards).toBe(1)
    const name = Object.keys(site.files).find((f) => f.startsWith('boards/'))!
    const sealed = JSON.parse(site.files[name]!) as { data: string }
    const flipped = sealed.data.startsWith('A') ? `B${sealed.data.slice(1)}` : `A${sealed.data.slice(1)}`
    const tampered = { ...site.files, [name]: JSON.stringify({ ...sealed, data: flipped }) }
    expect(await openSite(code, reader(tampered))).toEqual({ ok: false, message: expect.stringContaining('could not be opened') })
  })

  it('gives every team a new key at each build, so an old board does not open with a new key', async () => {
    const keys = await deriveKeys('AAAA-AAAA-AAA1', salt, ROUNDS)
    const first = await sealSite([boardFor(1, 'Alpha Squad')], [{ team: 1, keys }], options)
    const second = await sealSite([boardFor(1, 'Alpha Squad')], [{ team: 1, keys }], { ...options, version: 2 })
    const firstBoard = Object.keys(first.files).find((f) => f.startsWith('boards/'))!
    const secondBoard = Object.keys(second.files).find((f) => f.startsWith('boards/'))!
    expect(firstBoard).not.toBe(secondBoard)
    // The second index with the first board file under the second's name: the second key does not open it.
    const mixed = { [INDEX_FILE]: second.files[INDEX_FILE]!, [secondBoard]: first.files[firstBoard]! }
    expect(await openSite('AAAA-AAAA-AAA1', reader(mixed))).toMatchObject({ ok: false })
  })
})

describe('the Player Access service', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: PlayerAccessService
  let id: string
  let gm = true

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-players-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    gm = true
    service = new PlayerAccessService(campaigns, maps, missions, () => gm, ROUNDS)
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo Squad', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Ruiz', rank: 'PO3', team: 2, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Dunn', status: 'active' } }, human)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const settings = () => campaigns.withDb(id, (db) => (db.prepare("SELECT key, value FROM setting WHERE key LIKE 'players:%'").all() as { key: string; value: string }[]).map((r) => r.value).join('\n'))
  const issue = async (person: number): Promise<string> => {
    const result = await service.issue(id, person)
    if (!result.ok || !result.code) throw new Error(result.ok ? 'no code' : result.message)
    return result.code
  }
  const open = async (code: string) => {
    const built = await service.build(id)
    if (!built.ok) throw new Error(built.message)
    return openSite(code, reader(built.files))
  }

  it('is a Game Master screen', () => {
    expect(SCREENS.find((s) => s.id === 'players')).toMatchObject({ group: 'Game Master', devOnly: true })
  })

  it('lists everyone with their team, and issues a code shown once and never kept', async () => {
    expect(service.view(id)!.people).toEqual([
      { id: 1, name: 'PO2 Miller', team: 1, teamName: 'Alpha Squad', status: 'active' },
      { id: 2, name: 'PO3 Ruiz', team: 2, teamName: 'Bravo Squad', status: 'active' },
      { id: 3, name: 'Dunn', status: 'active' }
    ])
    const code = await issue(1)
    expect(service.view(id)!.people[0]).toMatchObject({ issuedAt: expect.any(String) })
    const kept = settings()
    expect(kept).not.toContain(code)
    expect(kept).not.toContain(code.replace(/-/g, ''))
    expect(await open(code)).toMatchObject({ ok: true, board: { team: { name: 'Alpha Squad' } }, version: 1 })
  })

  it('opens each person’s own team board, and follows a person who changes team', async () => {
    const miller = await issue(1)
    const ruiz = await issue(2)
    expect(await open(miller)).toMatchObject({ board: { team: { id: 1 } } })
    expect(await open(ruiz)).toMatchObject({ board: { team: { id: 2 } } })
    world.apply(id, { op: 'update', table: 'person', id: 1, values: { team: 2 } }, { actor: 'human' })
    expect(await open(miller)).toMatchObject({ board: { team: { id: 2 } } })
  })

  it('stops an old code working when a new one is issued or the code is revoked', async () => {
    const old = await issue(1)
    const fresh = await issue(1)
    expect(fresh).not.toBe(old)
    expect(await open(old)).toMatchObject({ ok: false })
    expect(await open(fresh)).toMatchObject({ ok: true })
    await issue(2)
    expect(service.revoke(id, 1)).toMatchObject({ ok: true })
    expect(await open(fresh)).toMatchObject({ ok: false })
  })

  it('issues and revokes only in Dev mode, and only to someone in a team', async () => {
    expect(await service.issue(id, 3)).toEqual({ ok: false, message: "Put Dunn in a team first: a code opens their team's board." })
    expect(await service.issue(id, 99)).toEqual({ ok: false, message: 'That person is not in the task organization.' })
    expect(await service.build(id)).toEqual({ ok: false, message: 'No one has a code yet. Issue one first.' })
    gm = false
    expect(await service.issue(id, 1)).toEqual({ ok: false, message: 'Player codes can only be issued in Dev mode.' })
    expect(service.revoke(id, 1)).toEqual({ ok: false, message: 'Player codes can only be revoked in Dev mode.' })
    expect(await service.issue('nope', 1)).toEqual({ ok: false, message: 'That campaign was not found.' })
  })
})
