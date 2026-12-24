import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore, schemaVersion } from '../src/main/storage/campaignStore'
import {
  allowedResponses,
  grade,
  intelAge,
  intelBehind,
  intelLines,
  isStale,
  issueBlocked,
  prepareMission,
  prepareReport,
  prepareResponse,
  statusLabel,
  type MissionItem,
  type NewIntelReport,
  type NewMissionItem
} from '../src/shared/briefing'
import { briefingApi, type BriefingApi } from '../src/shared/briefingService'
import type { CampaignSummary } from '../src/shared/campaign'
import { getGuidance } from '../src/shared/guidance'
import { getProfile, PROFILES } from '../src/shared/profiles'
import { BELIEF_STATUS_CHOICES, BELIEF_STATUS_LABELS, SALUTE, WORLD } from '../src/shared/world'
import { screenLabel, SCREENS } from '../src/renderer/navigation'

const campaign = (profileId: 'sog' | 'seal', cycle = 0): CampaignSummary => ({
  id: 'RW_TEST_ABC',
  name: 'Test',
  profileId,
  aggressorId: 'nva',
  maps: ['rtbf_oscar_eight', 'rtbf_tien_giang'],
  cycle,
  gameTime: '1968-03-01T06:00',
  createdAt: '2026-11-17T00:00:00.000Z',
  lastOpenedAt: '2026-11-17T00:00:00.000Z'
})

const report = (o: Partial<NewIntelReport> = {}): NewIntelReport => ({
  subject: 'Truck park',
  source: 'covey',
  reliability: 'B',
  credibility: 3,
  map: 'RTBF_OSCAR_EIGHT',
  grid: '0345 1290',
  body: 'Six trucks under canopy.',
  ...o
})

const mission = (o: Partial<NewMissionItem> = {}): NewMissionItem => ({
  missionType: 'area-recon',
  target: 'Target Juliet-9',
  summary: 'Recon the valley.',
  ...o
})

const asItem = (value: Omit<MissionItem, 'id'>, id = 1): MissionItem => ({ ...value, id })

describe('briefer roles and guidance', () => {
  it('gives SEAL Teams the NILO with leads and MACV-SOG the Ops Officer with taskings', () => {
    const [sog, seal] = PROFILES
    expect(sog!.briefer).toMatchObject({ title: 'Ops Officer', flow: 'tasking', item: 'tasking' })
    expect(seal!.briefer).toMatchObject({ title: 'NILO', flow: 'leads', item: 'lead' })
  })

  it.each(PROFILES)('$label has guidance with sources, mission types and rules', (profile) => {
    const g = getGuidance(profile.id)
    expect(g.profileId).toBe(profile.id)
    expect(g.intelSources.length).toBeGreaterThan(0)
    expect(g.missionTypes.length).toBeGreaterThan(0)
    expect(new Set(g.missionTypes.map((t) => t.id)).size).toBe(g.missionTypes.length)
    expect(g.rules.maxActive).toBeGreaterThan(0)
    expect(Array.isArray(g.guidance)).toBe(true)
  })

  it('SOG holds one tasking at a time; SEAL leads go stale', () => {
    expect(getGuidance('sog').rules).toEqual({ maxActive: 1, leadLifetimeCycles: null })
    expect(getGuidance('seal').rules.leadLifetimeCycles).toBeGreaterThan(0)
  })

  it('names the sub-sections after the briefer and nests them under the S-2 and S-3 Shops', () => {
    const [sog, seal] = PROFILES
    const reports = SCREENS.find((s) => s.briefer === 'reports')!
    const missions = SCREENS.find((s) => s.briefer === 'missions')!
    expect(reports.parent).toBe('intel')
    expect(missions.parent).toBe('blufor')
    expect(screenLabel(reports, seal!)).toBe('NILO Reports')
    expect(screenLabel(missions, seal!)).toBe('NILO Leads')
    expect(screenLabel(missions, sog!)).toBe('Ops Officer Taskings')
    // A sub-section follows its parent in the sidebar.
    expect(SCREENS.indexOf(missions)).toBe(SCREENS.findIndex((s) => s.id === 'blufor') + 1)
    expect(SCREENS.indexOf(reports)).toBe(SCREENS.findIndex((s) => s.id === 'intel') + 1)
  })
})

describe('intel reports', () => {
  it('accepts a graded report and tidies the map and grid', () => {
    const checked = prepareReport(report(), campaign('sog', 3))
    expect(checked).toMatchObject({ value: { cycle: 3, map: 'rtbf_oscar_eight', grid: '03451290', reliability: 'B', credibility: 3 } })
    expect(grade({ reliability: 'B', credibility: 3 })).toBe('B-3')
  })

  it('allows a report with no place', () => {
    expect(prepareReport(report({ map: '', grid: '' }), campaign('sog'))).toHaveProperty('value')
  })

  it.each([
    ['a missing subject', { subject: ' ' }, /Subject is required/],
    ['a source from the other profile', { source: 'hoi-chanh' }, /source/],
    ['a bad reliability', { reliability: 'G' as never }, /reliability/],
    ['a bad credibility', { credibility: 7 as never }, /credibility/],
    ['a map outside the AO', { map: 'Altis' }, /AO maps/],
    ['a short grid', { grid: '1234' }, /8 digits/],
    ['an overlong body', { body: 'x'.repeat(4001) }, /too long/]
  ])('rejects %s', (_label, change, problem) => {
    const checked = prepareReport(report(change), campaign('sog'))
    expect('problem' in checked && checked.problem).toMatch(problem)
  })
})

describe('leads and taskings', () => {
  it('issues a SEAL lead that stays open for the guidance lifetime', () => {
    const checked = prepareMission(mission({ missionType: 'ambush' }), campaign('seal', 4), [], 4)
    expect(checked).toMatchObject({ value: { kind: 'leads', status: 'open', expiresCycle: 6 } })
  })

  it('issues a SOG tasking with no expiry, and only one at a time', () => {
    const c = campaign('sog')
    const first = prepareMission(mission(), c, [], 0)
    expect(first).toMatchObject({ value: { kind: 'tasking', expiresCycle: undefined } })
    const existing = [asItem((first as { value: Omit<MissionItem, 'id'> }).value)]
    expect(issueBlocked(c, existing, undefined, 0)).toMatch(/Ops Officer has a tasking in hand/)
    expect(prepareMission(mission(), c, existing, 0)).toHaveProperty('problem')
    // Once it is closed the next one can be issued.
    expect(issueBlocked(c, [{ ...existing[0]!, status: 'complete' }], undefined, 0)).toBeUndefined()
  })

  it('caps SEAL leads at the guidance limit, not counting stale ones', () => {
    const c = campaign('seal', 0)
    const lead = asItem((prepareMission(mission({ missionType: 'raid' }), c, [], 0) as { value: Omit<MissionItem, 'id'> }).value)
    // Two at most (the user, 20 December 2026).
    const five = Array.from({ length: 2 }, (_, i) => ({ ...lead, id: i + 1 }))
    expect(issueBlocked(c, five, undefined, 0)).toMatch(/2 active leads/)
    expect(issueBlocked(campaign('seal', 3), five, undefined, 3)).toBeUndefined()
    // A passed lead frees its slot, but a pushed-back SOG tasking still waits on the Ops Officer.
    expect(issueBlocked(c, five.map((l, i) => (i === 0 ? { ...l, status: 'declined' as const } : l)), undefined, 0)).toBeUndefined()
    const tasking = asItem((prepareMission(mission(), campaign('sog'), [], 0) as { value: Omit<MissionItem, 'id'> }).value)
    expect(issueBlocked(campaign('sog'), [{ ...tasking, status: 'declined' }], undefined, 0)).toBeDefined()
  })

  it('rejects a mission type from the other profile and an expiry in the past', () => {
    expect(prepareMission(mission({ missionType: 'ambush' }), campaign('sog'), [], 0)).toHaveProperty('problem')
    const past = prepareMission(mission({ missionType: 'raid', expiresCycle: 1 }), campaign('seal', 2), [], 2)
    expect('problem' in past && past.problem).toMatch(/cycle 2 or later/)
  })

  it('follows the response rules and needs a reason to pass or push back', () => {
    const c = campaign('sog')
    const item = asItem((prepareMission(mission(), c, [], 0) as { value: Omit<MissionItem, 'id'> }).value)
    expect(allowedResponses(item, 0)).toEqual(['accepted', 'declined', 'cancelled'])
    expect(prepareResponse(item, 'declined', '', 0)).toMatchObject({ problem: /reason for the pushback/ })
    expect(prepareResponse(item, 'declined', 'Too hot after last insert', 0)).toMatchObject({ value: { status: 'declined', response: 'Too hot after last insert' } })
    expect(prepareResponse(item, 'complete', '', 0)).toHaveProperty('problem')
    expect(statusLabel({ ...item, status: 'declined' }, 0)).toBe('Pushback')
  })

  it('shows an untaken lead as stale after its cycle and only lets it be withdrawn', () => {
    const lead = asItem((prepareMission(mission({ missionType: 'raid' }), campaign('seal', 0), [], 0) as { value: Omit<MissionItem, 'id'> }).value)
    expect(isStale(lead, 2)).toBe(false)
    expect(isStale(lead, 3)).toBe(true)
    expect(statusLabel(lead, 3)).toBe('Stale')
    expect(allowedResponses(lead, 3)).toEqual(['cancelled'])
    expect(statusLabel({ ...lead, status: 'accepted' }, 3)).toBe('Selected')
  })
})

describe('briefing storage and API', () => {
  let dir: string
  let campaigns: CampaignStore
  let api: BriefingApi
  let id: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-brief-'))
    campaigns = new CampaignStore(dir)
    const store = new BriefingStore(campaigns)
    api = briefingApi({
      campaign: (cid) => campaigns.get(cid),
      get: (cid) => store.get(cid),
      leadCycle: (cid) => campaigns.get(cid)?.cycle ?? 0,
      addReport: (cid, r) => store.addReport(cid, r),
      addMission: (cid, m) => store.addMission(cid, m),
      updateMission: (cid, mid, change) => store.updateMission(cid, mid, change),
      remove: (cid, kind, mid) => store.remove(cid, kind, mid)
    })
    id = campaigns.create({ name: 'Brief', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('is at the newest schema version', () => {
    expect(schemaVersion()).toBe(25)
  })

  it('keeps the target kind a lead is about, by id or label, and refuses one not of its type', async () => {
    // Each for a team of its own, so SEAL's limit of two per team never stands in the way.
    const byId = await api.addMissionItem(id, { ...mission({ missionType: 'raid', map: 'rtbf_tien_giang' }), team: 1, targetKind: 'namedManAlive' })
    expect(byId.ok && byId.briefing.missions[0]!.targetKind).toBe('namedManAlive')
    const byLabel = await api.addMissionItem(id, { ...mission({ missionType: 'raid', target: 'Hut', map: 'rtbf_tien_giang' }), team: 2, targetKind: 'a target to destroy' })
    expect(byLabel.ok && byLabel.briefing.missions.find((m) => m.target === 'Hut')!.targetKind).toBe('site')
    expect(await api.addMissionItem(id, { ...mission({ missionType: 'raid', map: 'rtbf_tien_giang' }), team: 3, targetKind: 'boats' })).toMatchObject({ ok: false, message: 'Choose a target kind of that type of mission.' })
    // None given: none kept (a lead from before kinds, or typed by hand with none).
    const none = await api.addMissionItem(id, { ...mission({ missionType: 'raid', target: 'Plain', map: 'rtbf_tien_giang' }), team: 4 })
    expect(none.ok && none.briefing.missions.find((m) => m.target === 'Plain')!.targetKind).toBeUndefined()
  })

  it('saves, answers and deletes leads and reports in the campaign file', async () => {
    const added = await api.addIntelReport(id, report({ source: 'hoi-chanh', map: 'rtbf_tien_giang', grid: '' }))
    expect(added).toMatchObject({ ok: true, briefing: { reports: [{ subject: 'Truck park', source: 'hoi-chanh', grid: undefined }] } })

    const issued = await api.addMissionItem(id, mission({ missionType: 'pow-snatch', target: 'Village tax collector', map: 'rtbf_tien_giang', grid: '1111 2222' }))
    expect(issued.ok).toBe(true)
    const lead = issued.ok ? issued.briefing.missions[0]! : undefined
    expect(lead).toMatchObject({ kind: 'leads', status: 'open', expiresCycle: 2, grid: '11112222' })

    const picked = await api.respondToMission(id, lead!.id, 'accepted', 'Planning for tomorrow night')
    expect(picked).toMatchObject({ ok: true, briefing: { missions: [{ status: 'accepted', response: 'Planning for tomorrow night' }] } })

    // Survives reopening the file.
    const reread = await api.getBriefing(id)
    expect(reread.ok && reread.briefing.missions[0]!.status).toBe('accepted')

    const removed = await api.removeBriefingItem(id, 'mission', lead!.id)
    expect(removed.ok && removed.briefing.missions).toEqual([])
  })

  it('keeps the reports a lead rests on, and when each report was filed', async () => {
    const first = await api.addIntelReport(id, report({ source: 'pru', map: 'rtbf_tien_giang', grid: '' }))
    const held = first.ok ? first.briefing.reports[0]! : undefined
    // Filed at the campaign's clock when typed in by hand.
    expect(held).toMatchObject({ gameTime: '1966-02-01T06:00' })
    const issued = await api.addMissionItem(id, { ...mission({ missionType: 'raid', map: 'rtbf_tien_giang' }), basis: [held!.id, held!.id, -3, 'x' as never] })
    expect(issued.ok && issued.briefing.missions[0]!.basis).toEqual([held!.id])
    // A selected lead can be put back on offer while the team changes its mind; a tasking cannot.
    const lead = issued.ok ? issued.briefing.missions[0]! : undefined
    await api.respondToMission(id, lead!.id, 'accepted')
    expect(await api.respondToMission(id, lead!.id, 'open')).toMatchObject({ ok: true, briefing: { missions: [{ status: 'open' }] } })
    // A deleted report is simply not found behind the lead.
    const removed = await api.removeBriefingItem(id, 'report', held!.id)
    expect(removed.ok && intelBehind(removed.briefing.missions[0]!, removed.briefing.reports)).toEqual([])
  })

  it('refuses unknown campaigns and bad input without creating files', async () => {
    expect(await api.getBriefing('RW_NOPE_123')).toEqual({ ok: false, message: 'Campaign RW_NOPE_123 was not found.' })
    expect(campaigns.fileFor('RW_NOPE_123')).toBeUndefined()
    expect(await api.getBriefing('../evil')).toMatchObject({ ok: false })
    expect(await api.addIntelReport(id, null as never)).toMatchObject({ ok: false, message: 'No report was given.' })
    expect(await api.respondToMission(id, 999, 'accepted')).toMatchObject({ ok: false })
    expect(await api.removeBriefingItem(id, 'other' as never, 1)).toMatchObject({ ok: false })
  })

  it('upgrades a version 2 campaign file to the current version', () => {
    const file = campaigns.fileFor(id)!
    const db = new DatabaseSync(file)
    db.exec('DROP TABLE intel_report; DROP TABLE mission_item; DROP TABLE faction_assets; DROP TABLE world_record; DROP TABLE world_seq; DROP TABLE event; DROP TABLE mission; DROP TABLE exchange_log; DROP TABLE setting; DROP TABLE ai_run; DROP TABLE proposal; DROP TABLE map_note; DROP TABLE map_stroke; DROP TABLE map_string; DROP TABLE map_reply; DROP TABLE map_link; DROP TABLE story; DROP TABLE other_side; ALTER TABLE campaign DROP COLUMN game_time; ALTER TABLE campaign DROP COLUMN kind; PRAGMA user_version = 2;')
    db.close()
    expect(new BriefingStore(campaigns).get(id)).toEqual({ reports: [], missions: [] })
    const check = new DatabaseSync(file)
    expect(check.prepare('PRAGMA user_version').get()).toEqual({ user_version: schemaVersion() })
    check.close()
  })
})

describe('the intel behind a lead', () => {
  const filed = (id: number, o: Partial<NewIntelReport>, cycle: number, gameTime?: string) => {
    const r = prepareReport(report(o), campaign('sog', cycle), new Date(), gameTime)
    if (!('value' in r)) throw new Error(r.problem)
    return { ...r.value, id }
  }
  const held = [
    filed(4, { reliability: 'C', credibility: 3, subject: 'Old rumour' }, 1, '1968-03-01T06:00'),
    filed(9, { reliability: 'B', credibility: 2, subject: 'Fresh sighting' }, 3, '1968-03-04T02:00'),
    filed(11, { reliability: 'B', credibility: 2, subject: 'Unrelated' }, 3)
  ]

  it('lists the reports a lead rests on, best graded first, and how old each is', () => {
    const lead = { basis: [4, 9] }
    expect(intelBehind(lead, held).map((r) => r.subject)).toEqual(['Fresh sighting', 'Old rumour'])
    const lines = intelLines(lead, held, { gameTime: '1968-03-04T08:00', cycle: 3 })
    expect(lines).toEqual(['B-2, 6 hours old (filed 4 Mar 1968, 0200): Fresh sighting', 'C-3, 3 days old (filed 1 Mar 1968, 0600): Old rumour'])
    // A report from before reports were dated is aged by cycle.
    expect(intelAge({ cycle: 1 }, { gameTime: '1968-03-04T08:00', cycle: 3 })).toBe('2 cycles old')
    expect(intelLines({}, held, { cycle: 3 })).toEqual([])
  })

  it('stamps a report with the clock it is filed at', () => {
    const stamped = prepareReport(report(), campaign('sog'), new Date(), '1968-03-05T22:00')
    expect('value' in stamped && stamped.value.gameTime).toBe('1968-03-05T22:00')
    const byHand = prepareReport(report(), campaign('sog'))
    expect('value' in byHand && byHand.value.gameTime).toBe('1968-03-01T06:00')
  })

  it('wants SEAL teams to have a choice of leads, and SOG one tasking at a time', () => {
    expect(getGuidance('seal').rules.minOnOffer).toBe(2)
    expect(getGuidance('sog').rules.minOnOffer).toBeUndefined()
    expect(getGuidance('sog').rules.maxActive).toBe(1)
  })
})

describe('the intelligence shop in each profile’s words', () => {
  it('is the S-2 Shop for MACV-SOG and Intelligence (NILO) for SEAL Teams', () => {
    const intel = SCREENS.find((s) => s.id === 'intel')!
    expect(screenLabel(intel, getProfile('sog'))).toBe('S-2 Shop')
    expect(screenLabel(intel, getProfile('seal'))).toBe('Intelligence (NILO)')
    expect([getProfile('sog').terms.intelOffice, getProfile('seal').terms.intelOffice]).toEqual(['S-2', 'the NILO'])
  })

  it('grades items the period way, over the same stored values', () => {
    expect(BELIEF_STATUS_CHOICES.map((s) => BELIEF_STATUS_LABELS[s])).toEqual(['Confirmed', 'Probable', 'Possible', 'Superseded'])
    expect(BELIEF_STATUS_LABELS.assumed).toBe('Possible')
    const stored = WORLD.knowledge.fields.find((f) => f.key === 'status')!.choices!
    for (const value of [...BELIEF_STATUS_CHOICES, 'assumed']) expect(stored).toContain(value)
    expect(SALUTE.map(([letter]) => letter).join('')).toBe('SALUTE')
  })
})
