import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { cleanCampaignName, isCampaignId, makeCampaignId } from '../src/shared/campaign'
import { getProfile, isProfileId, PROFILE_IDS, PROFILES } from '../src/shared/profiles'

describe('profiles', () => {
  it('offers MACV-SOG and SEAL Teams', () => {
    expect(PROFILES.map((p) => p.id)).toEqual(['sog', 'seal'])
    expect(PROFILE_IDS).toEqual(['sog', 'seal'])
  })

  it.each(PROFILES)('$label has every term and a valid period', (profile) => {
    for (const term of Object.values(profile.terms)) expect(term.trim()).not.toBe('')
    expect(Object.keys(profile.terms).sort()).toEqual(['base', 'force', 'operation', 'team', 'teamPlural', 'teamShort'])
    expect(Date.parse(profile.period.start)).toBeLessThan(Date.parse(profile.period.end))
    expect(getProfile(profile.id)).toBe(profile)
  })

  it('rejects unknown profile IDs', () => {
    expect(isProfileId('sog')).toBe(true)
    expect(isProfileId('rangers')).toBe(false)
    expect(isProfileId(undefined)).toBe(false)
  })
})

describe('campaign IDs and names', () => {
  it('builds an ID from the name plus a random suffix', () => {
    const id = makeCampaignId('Operation Prairie Fire!', () => 0)
    expect(id).toBe('RW_OPERATION_PRAIRI_AAA')
    expect(isCampaignId(id)).toBe(true)
  })

  it('falls back when the name has no letters or digits', () => {
    expect(makeCampaignId('???', () => 0)).toBe('RW_CAMPAIGN_AAA')
  })

  it('only accepts IDs that are safe as file names', () => {
    expect(isCampaignId('RW_ABC_123')).toBe(true)
    expect(isCampaignId('../RW_ABC')).toBe(false)
    expect(isCampaignId('rw_abc')).toBe(false)
    expect(isCampaignId(42)).toBe(false)
  })

  it('tidies names and rejects empty or long ones', () => {
    expect(cleanCampaignName('  Op   Tailwind ')).toBe('Op Tailwind')
    expect(cleanCampaignName('   ')).toBeUndefined()
    expect(cleanCampaignName('x'.repeat(61))).toBeUndefined()
    expect(cleanCampaignName(7)).toBeUndefined()
  })
})

describe('CampaignStore', () => {
  let dir: string
  let store: CampaignStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-campaigns-'))
    store = new CampaignStore(dir)
  })

  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('starts empty', () => {
    expect(store.list()).toEqual([])
  })

  it('creates a campaign and reads it back', () => {
    const created = store.create('Recondo', 'sog', new Date('2026-11-16T10:00:00Z'))
    expect(created).toMatchObject({ name: 'Recondo', profileId: 'sog', cycle: 0, createdAt: '2026-11-16T10:00:00.000Z' })
    expect(created.id).toMatch(/^RW_RECONDO_[A-Z0-9]{3}$/)
    expect(store.get(created.id)).toEqual(created)
  })

  it('keeps each campaign in its own file, at the current schema version', () => {
    const { id } = store.create('Delta', 'seal')
    const db = new DatabaseSync(join(dir, `${id}.sqlite`))
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 })
    db.close()
  })

  it('lists the most recently opened first', () => {
    const a = store.create('Alpha', 'sog', new Date('2026-11-01T00:00:00Z'))
    const b = store.create('Bravo', 'seal', new Date('2026-11-02T00:00:00Z'))
    expect(store.list().map((c) => c.id)).toEqual([b.id, a.id])
    store.markOpened(a.id, new Date('2026-11-03T00:00:00Z'))
    expect(store.list().map((c) => c.id)).toEqual([a.id, b.id])
  })

  it('gives two campaigns with the same name different IDs', () => {
    const first = store.create('Same', 'sog')
    const second = store.create('Same', 'sog')
    expect(first.id).not.toBe(second.id)
    expect(store.list()).toHaveLength(2)
  })

  it('skips files that are not campaigns', () => {
    store.create('Real', 'sog')
    writeFileSync(join(dir, 'RW_BROKEN_AAA.sqlite'), 'not a database')
    writeFileSync(join(dir, 'notes.txt'), 'hello')
    expect(store.list().map((c) => c.name)).toEqual(['Real'])
  })

  it('refuses unsafe IDs and reports missing campaigns', () => {
    expect(store.get('../../etc')).toBeUndefined()
    expect(store.markOpened('RW_MISSING_AAA')).toBeUndefined()
  })
})
