import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { RECOVERY } from '../src/shared/guidance'
import { afterActionReport } from '../src/shared/afterAction'
import { newInstruction } from '../src/shared/mission'
import { deathsOf, timesBecame } from '../src/shared/personnel'
import { emptyRemains, mergeRemains, readRemainsStore, REMAINS_PER_MAP, REMAINS_SECTION, REMAINS_SETTING, remainsFrom, remainsRowsFor } from '../src/shared/remains'
import { readExport } from '../src/shared/rw2/exportDocument'
import { readImport } from '../src/shared/rw2/importDocument'
import { parseSqf } from '../src/shared/sqf/codec'

// The players' fallen left in the field (docs/REMAINS_PROPOSAL.md, build step 1): RW_2 reports bodies and body bags
// outside every Home Base under the fixed result `remains`; the app keeps them per map, merged by ID, and sends the
// ones in the field back in every import on that map until they are recovered.

// RW_2 has no Remains system yet: the registry is made to know its section, as it will once RW_2 builds it.
vi.mock('../src/shared/rw2/registry', async (original) => {
  const real = await original<typeof import('../src/shared/rw2/registry')>()
  return {
    ...real,
    systemFor: (kind: string, id: string) => (kind === 'section' && id === 'remains' ? { kind: 'section', id: 'remains', settings: [] } : real.systemFor(kind as never, id))
  }
})

const body = (id: string, x: number) =>
  `[["id","${id}"],["kind","body"],["class","vn_b_men_sog_05"],["unitClass","vn_b_men_sog_05"],["loadout",[["vn_m16",""],[],[]]],["face","rtbf_cc_01"],["pos",[${x},2000,0.1]],["dir",90],["diedDate","1968-03-02"],["diedTime","14:20"]]`
const bag = (id: string, x: number) =>
  `[["id","${id}"],["kind","bag"],["class","ACE_bodyBagObject"],["unitClass","vn_b_men_sog_05"],["loadout",[]],["face",""],["pos",[${x},2000,0.1]],["dir",0],["diedDate","1968-03-02"],["diedTime","14:20"]]`
const gone = (id: string, how: string) =>
  `[["id","${id}"],["kind","bag"],["class","ACE_bodyBagObject"],["pos",[1000,2000,0.1]],["how","${how}"],["base","hb1"],["date","1968-03-03"],["time","06:10"]]`
const remainsResult = (inField: string[], removed: string[] = []) => `["remains",[["type","remains"],["remains",[${inField.join(',')}]],["removed",[${removed.join(',')}]]]]`
const exportDoc = (results: string, cycle = 3) =>
  readExport(`[["header",[["type","export"],["campaignId","RW_TEST"],["map","rtbf_tien_giang"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`).doc!
const iso = (minute: number) => new Date(Date.UTC(2026, 11, 11, 12, minute)).toISOString()

describe('reading and keeping remains', () => {
  it('reads bodies and bags in the field and removed, and nothing when the module was not in the session', () => {
    const report = remainsFrom(exportDoc(remainsResult([body('rm1', 1000), bag('rm2', 1100)], [gone('rm0', 'recovered')])))!
    expect(report.inField.map((r) => [r.id, r.kind])).toEqual([['rm1', 'body'], ['rm2', 'bag']])
    expect(report.removed.map((r) => [r.id, r.how, r.base])).toEqual([['rm0', 'recovered', 'hb1']])
    expect(remainsFrom(exportDoc('["camp_3_1",[["type","camp"]]]'))).toBeUndefined()
    // A malformed row is skipped, not the whole result; an unknown kind is malformed.
    expect(remainsFrom(exportDoc(remainsResult(['[["id","rm9"]]', body('rm3', 1200).replace('"body"', '"ghost"'), bag('rm4', 1300)])))!.inField.map((r) => r.id)).toEqual(['rm4'])
    // An unknown way of going is "gone", never "recovered".
    expect(remainsFrom(exportDoc(remainsResult([], [gone('rm5', 'eaten')])))!.removed[0]!.how).toBe('gone')
  })

  it('merges by ID: other sessions’ remains stay, a moved one moves, a recovered one stays recovered', () => {
    let store = mergeRemains(emptyRemains(), 'rtbf_tien_giang', remainsFrom(exportDoc(remainsResult([body('rm1', 1000), bag('rm2', 1100)])))!, 3, iso(1))
    // Another team's session that never saw rm2, with rm1 dragged a little: rm1 keeps when it was first left.
    store = mergeRemains(store, 'rtbf_tien_giang', remainsFrom(exportDoc(remainsResult([body('rm1', 1010)]), 4))!, 4, iso(2))
    expect(store.remains.map((r) => [r.id, r.pos[0], r.firstCycle, r.firstAt, r.cycle])).toEqual([
      ['rm1', 1010, 3, iso(1), 4],
      ['rm2', 1100, 3, iso(1), 3]
    ])
    // Carried home in one session...
    store = mergeRemains(store, 'rtbf_tien_giang', remainsFrom(exportDoc(remainsResult([], [gone('rm2', 'recovered')]), 5))!, 5, iso(3))
    // ...and a later paste from a session that started before cannot put it back.
    store = mergeRemains(store, 'rtbf_tien_giang', remainsFrom(exportDoc(remainsResult([bag('rm2', 1100)]), 6))!, 6, iso(4))
    expect(store.remains.find((r) => r.id === 'rm2')).toMatchObject({ row: '', removed: { how: 'recovered', cycle: 5, base: 'hb1' } })
    expect(remainsRowsFor(store, 'RTBF_TIEN_GIANG')).toEqual([parseSqf(body('rm1', 1010))])
    expect(remainsRowsFor(store, 'rtbf_oscar_eight')).toEqual([])
  })

  it('sends at most ten on a map, the ones longest in the field first', () => {
    let store = emptyRemains()
    for (let i = 0; i < REMAINS_PER_MAP + 2; i++) store = mergeRemains(store, 'rtbf_tien_giang', remainsFrom(exportDoc(remainsResult([bag(`rm${i}`, 1000 + i)]), 3 + i))!, 3 + i, iso(i))
    const sent = remainsRowsFor(store, 'rtbf_tien_giang').map((r) => (r as [string, string][])[0]![1])
    expect(sent).toHaveLength(REMAINS_PER_MAP)
    expect(sent).toEqual(Array.from({ length: REMAINS_PER_MAP }, (_, i) => `rm${i}`))
  })

  it('reads the kept store leniently', () => {
    const store = mergeRemains(emptyRemains(), 'rtbf_tien_giang', remainsFrom(exportDoc(remainsResult([body('rm1', 1000)])))!, 3, iso(1))
    const withFallen = { ...store, fallen: [{ person: 4, map: 'rtbf_tien_giang', mission: 3, grid: '01000200', at: iso(1) }] }
    expect(readRemainsStore(JSON.stringify(withFallen))).toEqual(withFallen)
    expect(readRemainsStore(JSON.stringify({ remains: [{ id: 'x' }], fallen: [{ person: 'nobody' }] }))).toEqual(emptyRemains())
    expect(readRemainsStore('not json')).toEqual(emptyRemains())
  })
})

describe('remains through the mission loop', () => {
  let dir: string
  let folder: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 11, 12, minute))
  const exportText = (cycle: number, results: string) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","rtbf_tien_giang"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`
  const campResult = (cycle: number) => `["camp_${cycle}_1",[["type","camp"],["grid","04520873"],["spawned",true],["kia",0],["contacts",[]]]]`
  const sent = () => readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8')).doc!.settings.get(REMAINS_SECTION)

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-remains-'))
    folder = join(dir, 'Recon.rtbf_tien_giang')
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    service = new MissionService(campaigns, world, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Canal camp', kind: 'camp', side: 'opfor', theater: 1, status: 'active', strength: 'light' } }, { actor: 'human' })
    expect(service.setFolder(id, 'rtbf_tien_giang', folder)).toMatchObject({ ok: true })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function draftCamp(): void {
    const mission = service.view(id)!.mission
    mission.instructions.push({ ...newInstruction('camp', mission, campaigns.assets(id)!, 'vc', 'localForce')!, grid: '0452 0873', entity: 1 })
    expect(service.saveDraft(id, mission)).toMatchObject({ ok: true })
  }

  it('keeps what an export reports and sends it back on that map until it is recovered', () => {
    draftCamp()
    expect(service.issue(id, at(1))).toMatchObject({ ok: true })
    expect(sent()).toBeUndefined()

    expect(service.acceptExport(id, exportText(1, `${campResult(1)},${remainsResult([body('rm1', 1000)])}`), at(2))).toMatchObject({ ok: true })
    expect(service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(3))).toMatchObject({ ok: true })

    draftCamp()
    const issued = service.issue(id, at(4))
    expect(issued.ok && issued.mission.remains).toBeTruthy()
    expect(sent()?.get('remains')).toEqual([parseSqf(body('rm1', 1000))])
    // The truth stays out of the world: no entity, no history.
    expect(JSON.stringify(world.state(id))).not.toContain('rm1')
    expect(JSON.stringify(world.events(id))).not.toContain('vn_m16')

    // A session with the module that never reports them changes nothing; one with no result at all neither.
    expect(service.acceptExport(id, exportText(2, campResult(2)), at(5))).toMatchObject({ ok: true })
    const kept = () => readRemainsStore(campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting WHERE key = ?').get(REMAINS_SETTING) as { value: string }).value))
    expect(kept().remains.map((r) => r.id)).toEqual(['rm1'])
    // Carried home: marked recovered, and not sent again.
    expect(service.acceptExport(id, exportText(2, `${campResult(2)},${remainsResult([], [gone('rm1', 'recovered')])}`), at(6))).toMatchObject({ ok: true })
    expect(kept().remains[0]).toMatchObject({ removed: { how: 'recovered', cycle: 2 } })
    expect(service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(7))).toMatchObject({ ok: true })
    draftCamp()
    expect(service.issue(id, at(8))).toMatchObject({ ok: true })
    expect(sent()).toBeUndefined()
  })

  // The team's word (build step 2): who it left in the field is MIA until the remains come home, then KIA.
  describe('the team’s word', () => {
    const person = () => world.state(id)!.person.find((p) => p.values.name === 'Miller')!
    const kept = () => readRemainsStore(campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting WHERE key = ?').get(REMAINS_SETTING) as { value: string } | undefined)?.value))
    beforeEach(() => {
      world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha', status: 'active' } }, { actor: 'human' })
      world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, { actor: 'human' })
    })

    it('records the man left behind as MIA with a spot report at the team’s grid, then KIA once he is brought home', () => {
      draftCamp()
      service.issue(id, at(1))
      service.acceptExport(id, exportText(1, `${campResult(1)},${remainsResult([body('rm1', 1000)])}`), at(2))
      // After Action is told how many the game reports left, never where.
      expect(service.view(id)!.fallen).toEqual({ out: [], leftBodies: 1, leftBags: 0, recovered: 0, guess: [] })
      expect(JSON.stringify(service.view(id)!.fallen)).not.toContain('1000')
      expect(service.close(id, { notes: '', hours: 24, people: [{ id: person().id, status: 'KIA', left: { grid: '0452 0873' } }], entities: [] }, at(3))).toMatchObject({ ok: true })
      expect(person().values.status).toBe('MIA')
      const report = world.state(id)!.knowledge.find((k) => String(k.values.belief).startsWith('Remains left in the field'))!
      expect(report.values).toMatchObject({ side: 'blufor', belief: 'Remains left in the field: PO2 Miller.', grid: '04520873', map: 'rtbf_tien_giang', status: 'reported' })
      expect(kept().fallen).toEqual([{ person: person().id, map: 'rtbf_tien_giang', mission: 1, grid: '04520873', at: at(3).toISOString(), belief: report.id }])

      // The next mission goes back for him: the game reports one carried home, so After Action ticks him already.
      draftCamp()
      service.issue(id, at(4))
      expect(service.view(id)!.fallen?.out).toEqual([{ person: person().id, grid: '04520873', mission: 1 }])
      service.acceptExport(id, exportText(2, `${campResult(2)},${remainsResult([], [gone('rm1', 'recovered')])}`), at(5))
      expect(service.view(id)!.fallen).toMatchObject({ recovered: 1, guess: [person().id] })
      expect(service.close(id, { notes: '', hours: 24, people: [], entities: [], broughtHome: [person().id] }, at(6))).toMatchObject({ ok: true })
      expect(person().values.status).toBe('KIA')
      expect(world.state(id)!.knowledge.find((k) => k.id === report.id)!.values.status).toBe('superseded')
      expect(kept().fallen[0]!.recovered).toEqual({ mission: 2, at: at(6).toISOString() })
      // The Wall counts his death once.
      expect(timesBecame(world.events(id), person().id, 'KIA')).toBe(1)
      expect(deathsOf(world.events(id), person().id)).toBe(1)
    })

    it('keeps one already KIA as KIA, says it once at a RON and again at close, and never guesses who came home', () => {
      world.apply(id, { op: 'create', table: 'person', values: { name: 'Brown', rank: 'PO3', team: 1, status: 'KIA' } }, { actor: 'human' })
      const brown = () => world.state(id)!.person.find((p) => p.values.name === 'Brown')!
      draftCamp()
      service.issue(id, at(1))
      service.acceptExport(id, exportText(1, campResult(1)), at(2))
      expect(service.remainOvernight(id, { hours: 24, people: [{ id: person().id, status: 'KIA', left: { grid: '' } }, { id: brown().id, status: 'KIA', left: { grid: '0452 0873' } }] }, at(3))).toMatchObject({ ok: true })
      expect(person().values.status).toBe('MIA')
      expect(brown().values.status).toBe('KIA')
      // Said again at close with a grid now: one entry each, the grid added, the spot report given then.
      expect(service.issue(id, at(4))).toMatchObject({ ok: true })
      expect(service.acceptExport(id, exportText(2, `${campResult(1)},${remainsResult([], [gone('rm8', 'recovered')])}`), at(5))).toMatchObject({ ok: true })
      // One recovered, two out: no guess.
      expect(service.view(id)!.fallen).toMatchObject({ recovered: 1, guess: [] })
      expect(service.close(id, { notes: '', hours: 24, people: [{ id: person().id, status: 'MIA', left: { grid: '0460 0880' } }], entities: [] }, at(6))).toMatchObject({ ok: true })
      expect(kept().fallen.map((f) => [f.person, f.grid])).toEqual([
        [person().id, '04600880'],
        [brown().id, '04520873']
      ])
      expect(world.state(id)!.knowledge.filter((k) => String(k.values.belief).startsWith('Remains') && k.values.status === 'reported').map((k) => k.values.grid)).toEqual(['04520873', '04600880'])
      expect(timesBecame(world.events(id), person().id, 'KIA')).toBe(0)
      // A debrief that cannot be read is refused whole.
      expect(service.close(id, { notes: '', hours: 24, people: [{ id: person().id, status: 'MIA', left: { grid: 7 } }], entities: [] }, at(7)).ok).toBe(false)
    })

    it('offers a recovery only on the map they lie on, and completes the tasking when they are brought home', () => {
      const campaign = campaigns.get(id)!
      expect(service.followOnTypes(campaign, 'rtbf_tien_giang')).not.toContain(RECOVERY)
      draftCamp()
      service.issue(id, at(1))
      service.acceptExport(id, exportText(1, campResult(1)), at(2))
      service.close(id, { notes: '', hours: 24, people: [{ id: person().id, status: 'KIA', left: { grid: '0452 0873' } }], entities: [] }, at(3))
      expect(service.fallenOn(id)).toEqual(['rtbf_tien_giang'])
      expect(service.followOnTypes(campaign, 'rtbf_tien_giang')).toContain(RECOVERY)
      expect(service.followOnTypes(campaign, 'rtbf_oscar_eight')).not.toContain(RECOVERY)
      expect(service.fallenFor(id).said).toEqual([{ name: 'PO2 Miller', map: 'rtbf_tien_giang', gridTheTeamGave: '04520873', leftOnMission: 1 }])

      const briefing = new BriefingStore(campaigns)
      briefing.addMission(id, { kind: 'leads', cycle: 2, missionType: RECOVERY, target: 'Remains of PO2 Miller', map: 'rtbf_tien_giang', grid: '04520873', summary: 'Bring him home.', status: 'accepted', createdAt: at(3).toISOString(), updatedAt: at(3).toISOString() })
      // No task placed: the mission check does not ask for one.
      draftCamp()
      expect(service.view(id)!.issues.some((i) => i.message.includes('no task of its own'))).toBe(false)
      service.issue(id, at(4))
      service.acceptExport(id, exportText(2, campResult(2)), at(5))
      expect(service.close(id, { notes: '', hours: 24, people: [], entities: [], broughtHome: [person().id] }, at(6))).toMatchObject({ ok: true, message: expect.stringContaining('complete') })
      expect(briefing.get(id).missions.find((m) => m.missionType === RECOVERY)?.status).toBe('complete')
      expect(service.fallenOn(id)).toEqual([])
    })

    it('counts one death on The Wall when a man left behind respawns and is brought home later', () => {
      draftCamp()
      service.issue(id, at(1))
      service.acceptExport(id, exportText(1, campResult(1)), at(2))
      service.close(id, { notes: '', hours: 24, people: [{ id: person().id, status: 'KIA', left: { grid: '0452 0873' } }], entities: [] }, at(3))
      expect(deathsOf(world.events(id), person().id)).toBe(1)
      // The player carries on: set back to active by hand.
      world.apply(id, { op: 'update', table: 'person', id: person().id, values: { status: 'active' } }, { actor: 'human' })
      draftCamp()
      service.issue(id, at(4))
      service.acceptExport(id, exportText(2, campResult(2)), at(5))
      service.close(id, { notes: '', hours: 24, people: [], entities: [], broughtHome: [person().id] }, at(6))
      // His status is left alone, his remains are home, and he died once.
      expect(person().values.status).toBe('active')
      expect(kept().fallen[0]!.recovered).toBeDefined()
      expect(deathsOf(world.events(id), person().id)).toBe(1)
      // Killed again later: a second death.
      world.apply(id, { op: 'update', table: 'person', id: person().id, values: { status: 'KIA' } }, { actor: 'human' })
      expect(deathsOf(world.events(id), person().id)).toBe(2)
    })

    it('puts the remains brought home in the after action report, as a count', () => {
      const mission = service.view(id)!.mission
      const report = afterActionReport(mission, readExport(exportText(1, remainsResult([body('rm2', 1500)], [gone('rm1', 'recovered')]))).doc!)
      expect(report.remainsRecovered).toBe(1)
      expect(report.remainsHome).toEqual(['The team brought home the remains of one of its fallen.'])
      expect(JSON.stringify(report)).not.toContain('1500')
    })
  })
})
