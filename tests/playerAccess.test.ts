import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SCREENS } from '../src/renderer/navigation'
import { campaignFile, deriveKeys, INDEX_FILE, newCode, newSalt, normalizeCode, SITE_FORMAT, type CampaignFile, type SiteIndex } from '../src/shared/boardCrypto'
import { FakeGitHub } from './fakeGitHub'
import { DUNN, MILLER, ROUNDS, RUIZ, siteHarness, type SiteHarness } from './siteHarness'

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
    expect(b.signKey).not.toBe(a.signKey)
    expect(a.signKey).not.toBe(a.lookup)
    // Another salt gives other keys for the same code.
    expect((await deriveKeys('K7QM-4XZP-9TRB', newSalt(), ROUNDS)).lookup).not.toBe(a.lookup)
  })
})

describe('Player Access, the app’s', () => {
  let h: SiteHarness
  beforeEach(() => {
    h = siteHarness()
  })
  afterEach(() => h.done())

  const stored = () => [...['site:codes', 'site:salt'].map((k) => h.store.get(k) ?? '')].join('\n')
  const issue = async (member: string): Promise<string> => {
    const result = await h.service.issue(member)
    if (!result.ok || !result.code) throw new Error(result.ok ? 'no code' : result.message)
    return result.code
  }

  it('is a Game Master screen in a campaign', () => {
    expect(SCREENS.find((s) => s.id === 'players')).toMatchObject({ group: 'Game Master', devOnly: true })
  })

  it('lists everyone on the roster in the group, and issues a code shown once and never kept', async () => {
    h.roster.members.push({ ...h.roster.members[2]!, id: '4000000000000004', name: 'Gone', inGroup: false })
    expect(h.service.view().people).toEqual([
      { id: MILLER, name: 'Miller', team: h.roster.teams[0]!.id, teamName: 'Alpha Squad', plays: true, discord: false },
      { id: RUIZ, name: 'Ruiz', team: h.roster.teams[1]!.id, teamName: 'Bravo Squad', plays: true, discord: false },
      { id: DUNN, name: 'Dunn', plays: false, discord: false }
    ])
    const code = await issue(MILLER)
    expect(h.service.view().people[0]).toMatchObject({ issuedAt: expect.any(String) })
    expect(stored()).not.toContain(code)
    expect(stored()).not.toContain(code.replace(/-/g, ''))
    // One code for every campaign: no campaign file holds anything of it.
    const id = h.campaign()
    const settings = h.campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting').all() as { value: string }[]).map((r) => r.value).join(' '))
    expect(settings).not.toContain(code.replace(/-/g, ''))
  })

  it('replaces a code when a new one is issued, and forgets it when revoked', async () => {
    await issue(MILLER)
    const first = JSON.parse(h.store.get('site:codes')!) as { member: string; keys: { lookup: string } }[]
    await issue(MILLER)
    const second = JSON.parse(h.store.get('site:codes')!) as { member: string; keys: { lookup: string } }[]
    expect(second).toHaveLength(1)
    expect(second[0]!.keys.lookup).not.toBe(first[0]!.keys.lookup)
    expect(await h.service.revoke(MILLER)).toMatchObject({ ok: true })
    expect(JSON.parse(h.store.get('site:codes')!)).toEqual([])
    expect(await h.service.issue('0000000000000000')).toEqual({ ok: false, message: 'That player is not on the roster.' })
  })

  it('has nothing where there is no store (the e2e runner and the agent)', async () => {
    const none = new (h.service.constructor as typeof import('../src/main/playerAccess').PlayerAccessService)(h.campaigns, h.maps, h.missions, h.site, undefined, () => true, { webDir: h.webDir, tokenStore: { load: () => undefined } as never })
    expect(await none.issue(MILLER)).toEqual({ ok: false, message: 'Player Access is not available here.' })
    expect(await none.connections()).toBeUndefined()
    expect(await none.autoTick()).toBe(false)
  })
})

describe('publishing the site', () => {
  let h: SiteHarness
  let gh: FakeGitHub
  let id: string
  beforeEach(() => {
    gh = new FakeGitHub()
    h = siteHarness({ fetch: gh.fetch })
    id = h.campaign()
  })
  afterEach(() => h.done())

  const setUp = () => {
    expect(h.service.setToken(gh.token)).toMatchObject({ ok: true, github: { hasToken: true, hint: `…${gh.token.slice(-4)}` } })
    expect(h.service.setRepo('https://github.com/me/team-boards')).toMatchObject({ ok: true, view: { repo: 'me/team-boards', url: 'https://me.github.io/team-boards/' } })
  }
  const index = () => JSON.parse(gh.files()[INDEX_FILE]!) as SiteIndex
  const key = () => h.site.shown().find((c) => c.id === id)!.key

  it('puts the page, the index and each shown campaign’s boards on gh-pages, open to read', async () => {
    setUp()
    expect(await h.service.checkRepo()).toMatchObject({ ok: true, message: expect.stringContaining('Nothing is published there yet') })
    const result = await h.service.publish()
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining('Published version 1: 1 campaign, 2 boards'), view: { version: 1, lastPublish: { ok: true, version: 1 } } })
    expect(Object.keys(gh.files())).toEqual(expect.arrayContaining(['index.html', 'assets/page.js', INDEX_FILE, campaignFile(key()), '.nojekyll', 'rwbm-site.json']))
    expect(index()).toMatchObject({ format: SITE_FORMAT, version: 1, iterations: ROUNDS, campaigns: [{ key: key(), name: 'Game Warden', single: false, teams: [{ name: 'Alpha Squad' }, { name: 'Bravo Squad' }] }] })
    const file = JSON.parse(gh.files()[campaignFile(key())]!) as CampaignFile
    expect(file.boards.map((b) => [b.team.name, b.site])).toEqual([
      ['Alpha Squad', key()],
      ['Bravo Squad', key()]
    ])
    expect(await h.service.checkRepo()).toMatchObject({ ok: true, message: expect.stringContaining('The team boards are there') })
  })

  it('puts up only the campaigns shown, and never an E2E campaign', async () => {
    setUp()
    const hidden = h.campaign('Hidden Op', false)
    const e2e = h.campaign('E2E 20261211-0100', false)
    expect(h.site.setShown(e2e, true)).toMatchObject({ ok: false })
    await h.service.publish()
    expect(index().campaigns.map((c) => c.name)).toEqual(['Game Warden'])
    expect(JSON.stringify(gh.files())).not.toContain('Hidden Op')
    const was = key()
    h.site.setShown(hidden, true)
    h.site.setShown(id, false)
    await h.service.publish()
    expect(index().campaigns.map((c) => c.name)).toEqual(['Hidden Op'])
    expect(gh.files()[campaignFile(was)]).toBeUndefined()
  })

  it('sends no code, key or token, and nothing of the codes but the salt', async () => {
    setUp()
    const issued = await h.service.issue(MILLER)
    const code = issued.ok ? issued.code! : ''
    await h.service.publish()
    const sent = gh.requests.map((r) => `${r.path} ${r.body ?? ''}`).join(' ')
    const stored = [...gh.blobs.values()].map((b) => new TextDecoder().decode(b)).join(' ')
    const keys = JSON.parse(h.store.get('site:codes')!) as { keys: { lookup: string; signKey: string } }[]
    for (const word of [code, code.replace(/-/g, ''), gh.token, keys[0]!.keys.lookup, keys[0]!.keys.signKey]) {
      expect(sent, word).not.toContain(word)
      expect(stored, word).not.toContain(word)
    }
  })

  it('counts only a Publish that reached GitHub, and says why one failed', async () => {
    setUp()
    gh.status = { empty: true }
    expect(await h.service.publish()).toMatchObject({ ok: false, message: expect.stringContaining('is empty') })
    expect(h.service.view()).toMatchObject({ version: 0, lastPublish: { ok: false, message: expect.stringContaining('is empty') } })
    gh.status = {}
    expect(await h.service.publish()).toMatchObject({ ok: true, view: { version: 1 } })
    expect(await h.service.publish()).toMatchObject({ ok: true, view: { version: 2 } })
  })

  it('asks before writing over a gh-pages branch it did not make', async () => {
    setUp()
    gh.seedForeign()
    expect(await h.service.publish()).toEqual({ ok: false, overwrite: true, message: expect.stringContaining('did not publish') })
    expect(h.service.view().version).toBe(0)
    expect(await h.service.publish(true)).toMatchObject({ ok: true })
  })

  it('knows when what players would see has changed since the last Publish', async () => {
    setUp()
    expect(h.service.status(id)).toMatchObject({ configured: true, shown: true, auto: false, upToDate: false, version: 0 })
    await h.service.publish()
    expect(h.service.status()).toMatchObject({ auto: true, upToDate: true, version: 1, url: 'https://me.github.io/team-boards/' })
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Hale', rank: 'PO1', team: 1, status: 'active' } }, { actor: 'human' })
    expect(h.service.status()).toMatchObject({ upToDate: false })
    await h.service.publish()
    expect(h.service.status()).toMatchObject({ upToDate: true, version: 2 })
    // A code changes nothing on the site: reading needs none.
    await h.service.issue(MILLER)
    expect(h.service.status()).toMatchObject({ upToDate: true })
    // Showing another campaign does.
    h.site.setShown(h.campaign('Second', false), true)
    expect(h.service.status()).toMatchObject({ upToDate: false })
  })

  it('publishes on its own once a change has settled, at most every six minutes', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 24, 12, minute))
    setUp()
    expect(await h.service.autoTick(at(0))).toBe(false)
    expect(await h.service.autoTick(at(1))).toBe(false)
    expect(h.service.view().version).toBe(0)
    await h.service.publish(false, at(2))
    const sent = gh.requests.length
    expect(await h.service.autoTick(at(10))).toBe(false)
    expect(gh.requests.length).toBe(sent)
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Hale', team: 1, status: 'active' } }, { actor: 'human' })
    expect(await h.service.autoTick(at(11))).toBe(false)
    expect(await h.service.autoTick(at(12))).toBe(true)
    expect(h.service.view()).toMatchObject({ version: 2, lastPublish: { ok: true, automatic: true } })
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Ruiz2', team: 1, status: 'active' } }, { actor: 'human' })
    expect(await h.service.autoTick(at(13))).toBe(false)
    expect(await h.service.autoTick(at(14))).toBe(false)
    expect(await h.service.autoTick(at(18))).toBe(true)
    expect(h.service.setAuto(false)).toMatchObject({ ok: true, status: { auto: false } })
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Dunn', team: 1, status: 'active' } }, { actor: 'human' })
    expect(await h.service.autoTick(at(30))).toBe(false)
    expect(await h.service.autoTick(at(31))).toBe(false)
  })

  it('stops publishing on its own rather than write over a gh-pages branch that is no longer the app’s', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 24, 12, minute))
    setUp()
    await h.service.publish(false, at(0))
    gh.seedForeign()
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Hale', team: 1, status: 'active' } }, { actor: 'human' })
    await h.service.autoTick(at(10))
    expect(await h.service.autoTick(at(11))).toBe(false)
    expect(gh.files()).toEqual({ 'index.html': '<h1>my blog</h1>' })
    expect(h.service.status()).toMatchObject({ auto: false, lastPublish: { ok: false, automatic: true } })
  })

  it('publishes only with a token, a repository and the page built, and keeps the token out of every campaign', async () => {
    expect(await h.service.publish()).toEqual({ ok: false, message: 'Name the GitHub repository first.' })
    h.service.setRepo('me/team-boards')
    expect(await h.service.publish()).toEqual({ ok: false, message: 'Paste a GitHub token first.' })
    expect(h.service.setToken('hunter2')).toEqual({ ok: false, message: expect.stringContaining('does not look like a GitHub token') })
    expect(h.service.setRepo('nonsense')).toMatchObject({ ok: false })
    setUp()
    rmSync(join(h.dir, 'web'), { recursive: true })
    expect(await h.service.publish()).toEqual({ ok: false, message: expect.stringContaining('npm run build:web') })
    const settings = h.campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting').all() as { value: string }[]).map((r) => r.value).join(' '))
    expect(settings).not.toContain(gh.token)
    expect(h.store.get('site:setup') ?? '').not.toContain(gh.token)
  })
})
