import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { newInstruction } from '../src/shared/mission'
import { afterActionReport, mergeReports } from '../src/shared/afterAction'
import { evaluateResultsRequest } from '../src/shared/aiJobs'
import { debriefBeliefs, debriefClaims, questionsFor, type DebriefAnswers } from '../src/shared/debrief'
import { emptyMission, resultRows, type Mission } from '../src/shared/mission'
import { claimOfReport, CONFIRMED_BY_PHOTO, photoMatches, photosConfirm, reconLines, reconPhotosFrom, reconView } from '../src/shared/reconPhotos'
import { readExport } from '../src/shared/rw2/exportDocument'
import { emptyWorld } from '../src/shared/world'

// RW_2 0.9.29's recon photos, from a real run of RW_2's reconphoto probe (15 December 2026) with the test player's
// Steam UID replaced. One Intel Turn-In, two visits: the first with two photos (three living men, a dead man and a
// crewed truck; then one of those men killed), the second with one more photo of the same five and a Photograph
// objective's film.
const TEXT = readFileSync(join(__dirname, 'fixtures', 'rw2-0.9.29-recon-photos-export.txt'), 'utf8')
const FAKE_UID = '76561190000000001'
const doc = readExport(TEXT).doc!
const MAP = 'rtbf_tien_giang'
const mission: Mission = { ...emptyMission(1, MAP), time: '1968-01-31T09:00' }

describe('reading the recon photos', () => {
  const roll = reconPhotosFrom([doc])

  it('counts every photo and each man or vehicle once, his last state winning', () => {
    expect(roll.photos).toBe(3)
    expect(roll.subjects.map((s) => s.id).sort()).toEqual(['2:210', '2:217', '2:224', '2:231', '2:234'])
    // Photographed alive on the first photo, killed and photographed again.
    expect(roll.subjects.find((s) => s.id === '2:217')).toMatchObject({ state: 'dead', kind: 'man', photos: 3 })
    expect(roll.subjects.find((s) => s.id === '2:234')).toMatchObject({ kind: 'vehicle', state: 'alive', crew: 1, grid: '03700541' })
  })

  it('counts a man once over several days', () => {
    expect(reconPhotosFrom([doc, doc]).subjects).toHaveLength(5)
    expect(reconPhotosFrom([doc, doc]).photos).toBe(6)
  })

  it('finds none in an export from before RW_2 0.9.29', () => {
    const old = readExport(TEXT.replace(/\["reconPhotos",\[/g, '["oldPhotos",[')).doc!
    expect(reconPhotosFrom([old, undefined])).toEqual({ photos: 0, subjects: [], spots: [] })
    expect(afterActionReport(mission, old).recon).toBeUndefined()
  })
})

describe('the after action report', () => {
  const report = afterActionReport(mission, doc)

  it('says what the photos show in kinds and counts, and counts them on each visit', () => {
    expect(report.recon).toHaveLength(1)
    expect(report.recon![0]).toMatch(/^The team's 3 recon photos show 4 enemy soldiers \(2 dead\) and 1 /)
    expect(report.broughtBack).toEqual([
      'rwtclient (Alpha 1-1) turned in 2 recon photos at 09:01.',
      'rwtclient (Alpha 1-1) turned in photos of 1 objective, 1 recon photo at 09:01.'
    ])
  })

  it('never gives a class, faction, id, grid or Steam UID', () => {
    const text = JSON.stringify(report)
    for (const secret of ['O_hssn', 'O_Truck', 'OPF_F', '2:2', '0369', '0370', FAKE_UID, 'uid']) expect(text).not.toContain(secret)
  })

  it('works out the photos again over a mission of several days', () => {
    expect(mergeReports([report, report]).recon).toHaveLength(2)
  })
})

describe('confirming what the team reported', () => {
  const { subjects, spots } = reconPhotosFrom([doc])
  const questions = questionsFor('sog')
  const answers: DebriefAnswers = {
    enemySeen: { rows: [{ size: '4', activity: 'resting by a truck', grid: '03690540', time: '0900' }, { size: '2', activity: 'walking', grid: '06000600' }] },
    installations: { rows: [{ what: 'Camp', grid: '03690540' }] },
    destroyed: { rows: [{ what: 'cargoTruck', count: 1, grid: '03700541', how: 'smallArms' }] }
  }

  it('makes a sighting a photo bears out confirmed, and leaves the rest the team’s word', () => {
    const beliefs = debriefBeliefs(questions, answers, mission, { cycle: 1, photos: { subjects, spots } })
    const by = (start: string) => beliefs.find((b) => String(b.belief).startsWith(start) && String(b.belief).includes('resting') === start.includes('resting'))
    const near = beliefs.find((b) => String(b.belief).includes('resting'))!
    expect(near).toMatchObject({ status: 'confirmed', grid: '03690540', source: `Team debrief, cycle 1; ${CONFIRMED_BY_PHOTO}` })
    expect(beliefs.find((b) => String(b.belief).includes('walking'))).toMatchObject({ status: 'reported', source: 'Team debrief, cycle 1' })
    // A place is borne out by a photo taken of it (the user, 15 December 2026); a truck photographed whole was not
    // destroyed.
    expect(beliefs.find((b) => String(b.belief).startsWith('Installations'))).toMatchObject({ status: 'confirmed', source: `Team debrief, cycle 1; ${CONFIRMED_BY_PHOTO}` })
    expect(beliefs.find((b) => String(b.belief).startsWith('The team destroyed'))).toMatchObject({ status: 'reported' })
    // The confirmed report keeps the team's own words and grid: nothing of the photo goes into it.
    expect(JSON.stringify(near)).not.toMatch(/O_hssn|2:2|03670540/)
    expect(by('Enemy seen')).toBeDefined()
  })

  it('without photos, every report is the team’s word as before', () => {
    expect(debriefBeliefs(questions, answers, mission, { cycle: 1 }).every((b) => b.status === 'reported')).toBe(true)
  })

  it('confirms a thing destroyed only by a vehicle photographed destroyed near it', () => {
    const wreck = subjects.map((s) => (s.id === '2:234' ? { ...s, state: 'destroyed' } : s))
    expect(photoMatches({ grid: '03700541', claim: 'destroyed', thing: 'unknown' }, wreck).map((s) => s.id)).toEqual(['2:234'])
    expect(photoMatches({ grid: '03700541', claim: 'destroyed' }, subjects)).toEqual([])
    // A dead man is never a thing destroyed.
    expect(photoMatches({ grid: '03670540', claim: 'destroyed' }, subjects.filter((s) => s.kind === 'man'))).toEqual([])
    expect(photoMatches({ grid: '09000900', claim: 'seen' }, subjects)).toEqual([])
  })

  it('confirms a place photographed from within 300 m with the camera towards it, enemy or none', () => {
    // Every photo of the sample was taken at 0369 0536 facing north.
    expect(spots).toHaveLength(3)
    expect(spots![0]).toEqual({ grid: '03690536', facing: 0 })
    const bare = { subjects: [], spots }
    expect(photosConfirm({ grid: '03690560', claim: 'place' }, bare)).toBe(true) // 240 m ahead
    expect(photosConfirm({ grid: '03690510', claim: 'place' }, bare)).toBe(false) // 260 m behind
    expect(photosConfirm({ grid: '03710536', claim: 'place' }, bare)).toBe(true) // 20 m aside: close enough either way
    expect(photosConfirm({ grid: '03990536', claim: 'place' }, bare)).toBe(false) // 300 m due east: off to the side
    expect(photosConfirm({ grid: '03690570', claim: 'place' }, bare)).toBe(false) // 340 m: too far
    // A sighting needs the enemy in the photo, not just a photo taken there.
    expect(photosConfirm({ grid: '03690560', claim: 'seen' }, bare)).toBe(false)
    expect(photosConfirm({ grid: '03690560', claim: 'place' }, { subjects: [] })).toBe(false)
  })

  it('tells the game master which reports the photos bore out and what nobody reported', () => {
    const roll = reconPhotosFrom([doc])
    const view = reconView(roll, [{ text: 'Enemy seen: 2 men at 0367 0540', claim: claimOfReport('Enemy seen: 2 men', '03670540') }])!
    expect(view.photosTurnedIn).toBe(3)
    expect(view.theTeamsReportsThePhotosConfirm).toEqual(['Enemy seen: 2 men at 0367 0540'])
    // Every subject within 300 m of the report is covered by it; here all five stand within it.
    expect(view.photographedButNotReported).toEqual([])
    const none = reconView(roll, [])!
    expect(none.photographedButNotReported.reduce((n, x) => n + x.count, 0)).toBe(5)
    expect(reconView({ photos: 0, subjects: [] }, [])).toBeUndefined()
    expect(debriefClaims(questions, answers).map((c) => c.claim.claim)).toEqual(['seen', 'seen', 'place', 'destroyed'])
  })
})

describe('the game master’s evaluation', () => {
  it('is given the photos and never a Steam UID', () => {
    const results = resultRows(mission, doc)
    const recon = reconView(reconPhotosFrom([doc]), [])
    const request = evaluateResultsRequest({ campaign: { name: 'C', cycle: 1, gameTime: '', blufor: 'SOG', enemy: 'NVA' }, mission, results, state: emptyWorld(), recon })
    expect(request.user).toContain('"reconPhotos"')
    expect(request.user).toContain('photographedButNotReported')
    expect(request.user).not.toContain(FAKE_UID)
    expect(request.user).not.toMatch(/"uid"/)
    expect(JSON.stringify(results)).not.toContain(FAKE_UID)
  })
})

describe('no Steam UID in the results a view is given', () => {
  it('leaves out the turn-ins’ uid and blanks the players’ own rows: RON saves, sensors, emplaced munitions', () => {
    const steam = (n: number) => `765611980000000${String(n).padStart(2, '0')}`
    const turnIn = TEXT.match(/\["probe_recon_it",.*?\]\]\]\]\]\]\]\]/)![0]
    const text = `[["header",[["type","export"],["campaignId","C"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[${turnIn},` +
      `["ron",[["type","ron"],["players",[["${steam(1)}","Miller","WEST","Alpha 1-1",[1,2,0],90,[]]]]]],` +
      `["sensors",[["type","sensorSystem"],["sensors",[["S1","glass",[1,2,0],"${steam(2)}","Miller","1968-01-31","09:00"]]],["removed",[]]]],` +
      `["emplaced",[["type","emplacedMunitions"],["munitions",[["vn_mine_m14","${steam(3)}",[1,2,0]]]]]]]]]`
    const results = resultRows(mission, readExport(text).doc!)
    const request = evaluateResultsRequest({ campaign: { name: 'C', cycle: 1, gameTime: '', blufor: 'SOG', enemy: 'NVA' }, mission, results, state: emptyWorld() })
    expect(results.map((r) => r.id).sort()).toEqual(['emplaced', 'probe_recon_it', 'ron', 'sensors'])
    expect(request.user).toContain('Miller')
    expect(request.user).not.toMatch(/7656119\d{10}/)
    expect(JSON.stringify(results)).not.toMatch(/7656119\d{10}/)
  })
})

describe('the lines for players', () => {
  it('say when the photos showed nothing', () => {
    expect(reconLines({ photos: 2, subjects: [] })).toEqual(['The team turned in 2 recon photos; none showed the enemy clearly.'])
    expect(reconLines({ photos: 0, subjects: [] })).toEqual([])
  })
})

describe('through the mission loop', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 15, 12, minute))
  // The probe's export as this campaign's, for the mission's cycle, with a camp of the mission's own beside it.
  const exportText = (cycle: number) =>
    TEXT.replace(/\["campaignId","[^"]*"\]/, `["campaignId","${id}"]`).replace(/\["cycle",1\]/, `["cycle",${cycle}]`).replace('["results",[', `["results",[["camp_${cycle}_1",[["type","camp"],["grid","04520873"],["spawned",true],["kia",0],["contacts",[]]]],`)

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-recon-'))
    const folder = join(dir, 'Recon.rtbf_tien_giang')
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    service = new MissionService(campaigns, world, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Recon', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Canal camp', kind: 'camp', side: 'opfor', theater: 1, status: 'active', strength: 'light' } }, { actor: 'human' })
    expect(service.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('confirms the team’s spot reports and debrief at close, and tells the game master the rest', () => {
    const draft = service.view(id)!.mission
    draft.instructions.push({ ...newInstruction('camp', draft, campaigns.assets(id)!, 'vc', 'localForce')!, grid: '0452 0873', entity: 1 })
    expect(service.saveDraft(id, draft)).toMatchObject({ ok: true })
    // A spot report from before the mission went out is never touched.
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Old report of men here', status: 'reported', source: 'S-2', grid: '03690540', map: MAP } }, { actor: 'human' }, at(0))
    const issued = service.issue(id, at(1))
    expect(issued, JSON.stringify(issued)).toMatchObject({ ok: true })
    const cycle = service.view(id)!.mission.cycle
    // Sent from the team board during the mission: near the photographed men, and far from anything.
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Spot report: 4 men by a truck', status: 'reported', source: 'Spot report from PO2 Miller', grid: '03680540', map: MAP } }, { actor: 'player' }, at(2))
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Spot report: sampan', status: 'reported', source: 'Spot report from PO2 Miller', grid: '08000800', map: MAP } }, { actor: 'player' }, at(2))
    // Not the team's to confirm: a belief the AI proposed, and the report of the team's own fallen.
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Villagers say men camp here', status: 'reported', source: 'S-2 estimate', grid: '03690540', map: MAP } }, { actor: 'llm' }, at(2))
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Remains left in the field: Sgt Kowalski.', status: 'reported', source: 'Team debrief', grid: '03690540', map: MAP } }, { actor: 'human' }, at(2))
    expect(service.acceptExport(id, exportText(cycle), at(3))).toMatchObject({ ok: true })
    // Before the close nothing is marked yet: the spot report is matched as it stands and the debrief is to come.
    const before = service.reconFor(id, service.view(id)!.mission)!
    expect(before.theTeamsDebriefIsStillToCome).toBe(true)
    expect(before.theTeamsReportsThePhotosConfirm).toEqual(['Spot report: 4 men by a truck'])
    const answers = { enemySeen: { rows: [{ size: '3', activity: 'guarding', grid: '03690540' }] } }
    expect(service.close(id, { notes: '', hours: 24, people: [], entities: [], answers }, at(4))).toMatchObject({ ok: true })

    const beliefs = world.state(id)!.knowledge.map((k) => k.values)
    expect(beliefs.find((b) => b.belief === 'Spot report: 4 men by a truck')).toMatchObject({ status: 'confirmed', source: `Spot report from PO2 Miller; ${CONFIRMED_BY_PHOTO}` })
    expect(beliefs.find((b) => b.belief === 'Spot report: sampan')).toMatchObject({ status: 'reported' })
    expect(beliefs.find((b) => b.belief === 'Old report of men here')).toMatchObject({ status: 'reported' })
    expect(beliefs.find((b) => b.belief === 'Villagers say men camp here')).toMatchObject({ status: 'reported' })
    expect(beliefs.find((b) => String(b.belief).startsWith('Remains left'))).toMatchObject({ status: 'reported' })
    expect(beliefs.find((b) => String(b.belief).startsWith('Enemy seen'))).toMatchObject({ status: 'confirmed' })

    const closed = service.view(id)!
    const view = service.reconFor(id, service.lastOperation(id)!.days.at(-1)!)!
    expect(view.photosTurnedIn).toBe(3)
    expect(view.theTeamsReportsThePhotosConfirm.sort()).toEqual(['Enemy seen: 3, guarding at 0369 0540', 'Spot report: 4 men by a truck'])
    expect(closed.afterAction!.report.recon![0]).toMatch(/^The team's 3 recon photos show 4 enemy soldiers/)
    expect(JSON.stringify(closed.afterAction)).not.toMatch(/O_hssn|2:2|76561/)
  })
})
