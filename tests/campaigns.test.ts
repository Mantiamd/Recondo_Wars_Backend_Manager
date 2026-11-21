import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CampaignStore, schemaVersion } from '../src/main/storage/campaignStore'
import { AGGRESSORS, getAggressor, isAggressorId } from '../src/shared/aggressors'
import { cleanCampaignName, cleanNewCampaign, deleteConfirmed, isCampaignId, makeCampaignId, type NewCampaign } from '../src/shared/campaign'
import { cleanMapList, isWorldName, mapLabel, MAPS } from '../src/shared/maps'
import { EMBLEM_IDS, getProfile, isProfileId, PROFILE_IDS, PROFILES } from '../src/shared/profiles'

const newCampaign = (overrides: Partial<NewCampaign> = {}): NewCampaign => ({
  name: 'Recondo',
  profileId: 'sog',
  aggressorId: 'nva',
  maps: ['rtbf_oscar_eight'],
  ...overrides
})

describe('profiles', () => {
  it('offers MACV-SOG and SEAL Teams', () => {
    expect(PROFILES.map((p) => p.id)).toEqual(['sog', 'seal'])
    expect(PROFILE_IDS).toEqual(['sog', 'seal'])
  })

  it.each(PROFILES)('$label has every term, a valid period and known suggested maps', (profile) => {
    for (const term of Object.values(profile.terms)) expect(term.trim()).not.toBe('')
    expect(Object.keys(profile.terms).sort()).toEqual(['base', 'force', 'intelOffice', 'intelShop', 'operation', 'team', 'teamPlural', 'teamShort'])
    expect(Date.parse(profile.period.start)).toBeLessThan(Date.parse(profile.period.end))
    expect(getProfile(profile.id)).toBe(profile)
    for (const map of profile.maps) expect(MAPS.map((m) => m.worldName)).toContain(map)
    expect(EMBLEM_IDS).toContain(profile.emblem)
  })

  it('rejects unknown profile IDs', () => {
    expect(isProfileId('sog')).toBe(true)
    expect(isProfileId('rangers')).toBe(false)
    expect(isProfileId(undefined)).toBe(false)
  })
})

describe('aggressor profiles', () => {
  it('offers NVA, Viet Cong and NVA / Viet Cong', () => {
    expect(AGGRESSORS.map((a) => a.id)).toEqual(['nva', 'vc', 'nva_vc'])
    expect(getAggressor('nva_vc').forces).toEqual(['NVA', 'VC'])
  })

  it.each(AGGRESSORS)('$label has a description, forces and a known emblem', (aggressor) => {
    expect(aggressor.description.trim()).not.toBe('')
    expect(aggressor.forces.length).toBeGreaterThan(0)
    expect(EMBLEM_IDS).toContain(aggressor.emblem)
  })

  it('rejects unknown aggressor IDs', () => {
    expect(isAggressorId('vc')).toBe(true)
    expect(isAggressorId('pathet_lao')).toBe(false)
  })
})

describe('maps', () => {
  it('has unique, valid world names in the catalogue', () => {
    const names = MAPS.map((m) => m.worldName.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
    for (const m of MAPS) expect(isWorldName(m.worldName)).toBe(true)
  })

  it('cleans a chosen map list the way RW_2 compares names', () => {
    expect(cleanMapList([' rtbf_oscar_eight ', 'RTBF_OSCAR_EIGHT', 'rtbf_tien_giang'])).toEqual(['rtbf_oscar_eight', 'rtbf_tien_giang'])
    expect(cleanMapList([])).toBeUndefined()
    expect(cleanMapList(['bad name'])).toBeUndefined()
    expect(cleanMapList(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'])).toBeUndefined()
    expect(cleanMapList('rtbf_oscar_eight')).toBeUndefined()
  })

  it('labels known and unknown maps', () => {
    expect(mapLabel('RTBF_OSCAR_EIGHT')).toBe('Oscar Eight')
    expect(mapLabel('Altis')).toBe('Altis')
  })
})

describe('campaign IDs, names and wizard input', () => {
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

  it('accepts complete wizard input', () => {
    expect(cleanNewCampaign(newCampaign({ name: ' Recondo ' }))).toMatchObject({ campaign: newCampaign() })
  })

  it.each([
    ['name', { name: '' }, /name/],
    ['BLUFOR profile', { profileId: 'rangers' }, /SOG or SEAL/],
    ['aggressor', { aggressorId: 'pathet_lao' }, /NVA/],
    ['maps', { maps: [] }, /map/]
  ])('reports a missing %s', (_label, overrides, problem) => {
    const result = cleanNewCampaign({ ...newCampaign(), ...overrides })
    expect('problem' in result && result.problem).toMatch(problem)
  })

  it('rejects input that is not an object', () => {
    expect('problem' in cleanNewCampaign(null)).toBe(true)
  })

  it('confirms a delete only when the name is typed back', () => {
    expect(deleteConfirmed('Game Warden', 'game  warden ')).toBe(true)
    expect(deleteConfirmed('Game Warden', 'Game')).toBe(false)
    expect(deleteConfirmed('Game Warden', '')).toBe(false)
    expect(deleteConfirmed('Game Warden', undefined)).toBe(false)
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
    const created = store.create(newCampaign({ aggressorId: 'nva_vc', maps: ['rtbf_oscar_eight', 'rtbf_tien_giang'] }), new Date('2026-11-16T10:00:00Z'))
    expect(created).toMatchObject({
      name: 'Recondo',
      profileId: 'sog',
      aggressorId: 'nva_vc',
      maps: ['rtbf_oscar_eight', 'rtbf_tien_giang'],
      cycle: 0,
      createdAt: '2026-11-16T10:00:00.000Z'
    })
    expect(created.id).toMatch(/^RW_RECONDO_[A-Z0-9]{3}$/)
    expect(store.get(created.id)).toEqual(created)
  })

  it('keeps the AO maps in the order chosen', () => {
    const { id } = store.create(newCampaign({ maps: ['rtbf_tien_giang', 'rtbf_oscar_eight'] }))
    expect(store.get(id)?.maps).toEqual(['rtbf_tien_giang', 'rtbf_oscar_eight'])
  })

  it('keeps each campaign in its own file, at the current schema version', () => {
    const { id } = store.create(newCampaign({ profileId: 'seal' }))
    const db = new DatabaseSync(join(dir, `${id}.sqlite`))
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: schemaVersion() })
    db.close()
  })

  it('upgrades a campaign saved before Aggressor and AO existed', () => {
    const file = join(dir, 'RW_OLD_AAA.sqlite')
    const db = new DatabaseSync(file)
    db.exec(`CREATE TABLE campaign (id TEXT PRIMARY KEY, name TEXT NOT NULL, profile_id TEXT NOT NULL,
             cycle INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_opened_at TEXT NOT NULL);
             INSERT INTO campaign VALUES ('RW_OLD_AAA', 'Old', 'sog', 3, '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z');
             PRAGMA user_version = 1;`)
    db.close()
    expect(store.get('RW_OLD_AAA')).toMatchObject({ name: 'Old', cycle: 3, aggressorId: 'nva', maps: [] })
  })

  it('lists the most recently opened first', () => {
    const a = store.create(newCampaign({ name: 'Alpha' }), new Date('2026-11-01T00:00:00Z'))
    const b = store.create(newCampaign({ name: 'Bravo' }), new Date('2026-11-02T00:00:00Z'))
    expect(store.list().map((c) => c.id)).toEqual([b.id, a.id])
    store.markOpened(a.id, new Date('2026-11-03T00:00:00Z'))
    expect(store.list().map((c) => c.id)).toEqual([a.id, b.id])
  })

  it('gives two campaigns with the same name different IDs', () => {
    const first = store.create(newCampaign({ name: 'Same' }))
    const second = store.create(newCampaign({ name: 'Same' }))
    expect(first.id).not.toBe(second.id)
    expect(store.list()).toHaveLength(2)
  })

  it('skips files that are not campaigns', () => {
    store.create(newCampaign({ name: 'Real' }))
    writeFileSync(join(dir, 'RW_BROKEN_AAA.sqlite'), 'not a database')
    writeFileSync(join(dir, 'notes.txt'), 'hello')
    expect(store.list().map((c) => c.name)).toEqual(['Real'])
  })

  it('refuses unsafe IDs and reports missing campaigns', () => {
    expect(store.get('../../etc')).toBeUndefined()
    expect(store.markOpened('RW_MISSING_AAA')).toBeUndefined()
    expect(store.fileFor('../../etc')).toBeUndefined()
    expect(store.fileFor('RW_MISSING_AAA')).toBeUndefined()
  })

  it('gives the file to remove for a campaign, and drops it from the list once gone', () => {
    const { id } = store.create(newCampaign())
    const file = store.fileFor(id)
    expect(file).toBe(join(dir, `${id}.sqlite`))
    rmSync(file!)
    expect(store.list()).toEqual([])
  })
})
