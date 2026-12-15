import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import {
  advanceGameTime,
  buildImport,
  checkImport,
  checkMission,
  cleanDebrief,
  cleanMission,
  emptyMission,
  formatGameTime,
  isGameTime,
  campaignIdProblem,
  missionFileCampaignId,
  newInstruction,
  nextDay,
  readClockTime,
  startClock,
  type Mission,
  type MissionContext
} from '../src/shared/mission'
import { readImport, writeImport } from '../src/shared/rw2/importDocument'
import { briefingApi } from '../src/shared/briefingService'
import { isActive } from '../src/shared/briefing'

const assets = startingCampaignAssets('nva_vc')
const ctx: MissionContext = { campaign: { id: 'RW_TEST_ABC', maps: ['rtbf_tien_giang'] }, assets, worldSizes: { rtbf_tien_giang: 10240 } }
const errors = (mission: Mission, context = ctx) => checkMission(mission, context).filter((i) => i.level === 'error').map((i) => i.message)

function draft(): Mission {
  const mission = emptyMission(3, 'rtbf_tien_giang')
  const camp = newInstruction('camp', mission, assets, 'vc', 'localForce')!
  mission.instructions.push({ ...camp, label: 'Camp by the canal', grid: '0452 0873' })
  return mission
}

describe('building instructions', () => {
  it('fills a new instruction from the faction and tier chosen', () => {
    const [camp] = draft().instructions
    expect(camp).toMatchObject({ type: 'camp', id: 'camp_3_1', faction: 'vc', tier: 'localForce' })
    expect((camp!.overrides.sentryClassnames as string[])[0]).toBe('O_hssn_nlf68_squadleader_ak_localforce')
    // Bad civis are civilians whatever the faction, so they are left to the mod's default.
    expect(camp!.overrides.badCiviClassnames).toBeUndefined()
    // The troops who carry intel are the troops this faction fields.
    expect(camp!.overrides.intelCarriers).toEqual(camp!.overrides.sentryClassnames)
  })

  it('uses a different tier, or the other faction, when asked', () => {
    const mission = draft()
    const main = newInstruction('camp', mission, assets, 'vc', 'mainForce')!
    expect(main.id).toBe('camp_3_2')
    expect((main.overrides.sentryClassnames as string[])[0]).toBe('O_hssn_nlf68_squadleader_ak_regionalforce')
    const nva = newInstruction('footPatrol', mission, assets, 'nva')!
    expect((nva.overrides.unitClassnames as string[])[0]).toBe('O_hssn_pavn65_squadleader_type56')
  })

  it('a system with no enemy in it takes no faction', () => {
    expect(newInstruction('ambientSound', draft(), assets, 'vc')).toMatchObject({ faction: '', overrides: {} })
    expect(newInstruction('teleporter', draft(), assets)).toBeUndefined()
  })

  it('picks a faction that uses the system when none is named', () => {
    // The NVA come first in an NVA / Viet Cong campaign but do not use boats, so a boat route is Viet Cong.
    expect(newInstruction('boatRoute', draft(), assets)!.faction).toBe('vc')
    expect(newInstruction('convoy', draft(), assets)!.faction).toBe('nva')
  })
})

describe('checking a mission', () => {
  it('passes a sound draft', () => {
    expect(checkImport(draft(), ctx)).toEqual([])
  })

  it('says what is wrong in plain words', () => {
    const change = (edit: (m: Mission) => void) => {
      const mission = draft()
      edit(mission)
      return errors(mission)
    }
    expect(change((m) => (m.instructions = []))).toEqual(['The mission has no instructions yet, so there is nothing to send.'])
    expect(change((m) => (m.map = 'Altis'))).toEqual(['Choose one of the campaign’s maps for this mission.'])
    expect(change((m) => (m.instructions[0]!.grid = ''))).toEqual(['Camp by the canal: Camp needs an 8-digit grid.'])
    expect(change((m) => (m.instructions[0]!.grid = '9999 9999'))).toEqual(['Camp by the canal: grid 9999 9999 is off the map.'])
    expect(change((m) => (m.instructions[0]!.id = 'camp 1'))).toEqual(['Camp by the canal: the ID must be 1 to 40 letters, digits or underscores.'])
    expect(change((m) => m.instructions.push({ ...m.instructions[0]!, label: 'Second' }))).toEqual(["Second: the ID 'camp_3_1' is used more than once."])
    expect(change((m) => (m.instructions[0]!.overrides.sentryMin = 'two'))).toEqual(['Camp by the canal: Minimum sentries must be a number.'])
    expect(change((m) => (m.instructions[0]!.overrides.spawnMode = 'magic'))).toEqual(['Camp by the canal: Spawn mode must be one of: trigger, timer.'])
    expect(change((m) => (m.instructions[0]!.overrides.wings = true))).toEqual(["Camp by the canal: 'wings' is not a setting of Camp."])
    expect(change((m) => (m.instructions[0]!.extra.composition = '[["Land_Campfire_F",[0,0,0],0'))).toHaveLength(1)
    expect(change((m) => (m.instructions[0]!.extra.waypointGrids = '[]'))).toEqual(["Camp by the canal: Camp does not take 'waypointGrids'."])
    expect(change((m) => (m.instructions[0]!.type = 'teleporter'))).toEqual(["Camp by the canal: 'teleporter' is not something RW_2 can do."])
    expect(change((m) => (m.sections.playerOptions = {}))).toEqual(["The app does not write the 'playerOptions' settings section."])
  })

  it('refuses a system the faction does not use in this campaign', () => {
    const mission = draft()
    mission.instructions.push({ ...newInstruction('convoy', mission, assets, 'nva')!, faction: 'vc', label: 'Trucks', grid: '0452 0873' })
    expect(errors(mission)).toEqual(['Trucks: Viet Cong do not use Convoy in this campaign.'])
  })

  it('warns when the map is not in the library, so grids cannot be checked', () => {
    expect(checkMission(draft(), { ...ctx, worldSizes: {} })).toEqual([
      { level: 'warning', message: 'This map is not in the Map Library, so grids cannot be checked against its edges.' }
    ])
  })
})

describe('the import document', () => {
  it('carries the grid, the extra fields and only the settings that were changed', () => {
    const mission = draft()
    mission.instructions[0]!.extra.composition = '[["Land_Campfire_F",[0,0,0],0,false]]'
    mission.instructions[0]!.overrides.sentryMin = 4
    mission.sections.weather = { defaultWeather: 'fog' }
    const doc = buildImport('RW_TEST_ABC', mission)
    expect(doc.header).toEqual({ campaignId: 'RW_TEST_ABC', map: 'rtbf_tien_giang', cycle: 3 })
    const camp = doc.instructions[0]!
    expect([...camp.params.keys()]).toEqual(['grid', 'composition', 'sentryClassnames', 'intelCarriers', 'sentryMin'])
    expect(camp.params.get('grid')).toBe('04520873')
    expect(camp.params.get('composition')).toEqual([['Land_Campfire_F', [0, 0, 0], 0, false]])

    // What is written reads back as an import RW_2 would load.
    const back = readImport(writeImport(doc))
    expect(back.issues).toEqual([])
    expect(back.doc!.instructions[0]).toMatchObject({ type: 'camp', id: 'camp_3_1' })
    expect(back.doc!.settings.get('weather')!.get('defaultWeather')).toBe('fog')
  })
})

describe('debug', () => {
  it('is sent to every instruction only when the mission asks for it', () => {
    const mission = draft()
    expect(buildImport('RW_TEST_ABC', mission).instructions[0]!.params.has('debug')).toBe(false)
    mission.debug = true
    expect(buildImport('RW_TEST_ABC', mission).instructions[0]!.params.get('debug')).toBe(true)
    expect(cleanMission(JSON.parse(JSON.stringify(mission)), 3)!.debug).toBe(true)
    // A setting the user changed by hand still wins.
    mission.instructions[0]!.overrides.debug = false
    expect(buildImport('RW_TEST_ABC', mission).instructions[0]!.params.get('debug')).toBe(false)
  })
})

describe('input from the screens', () => {
  it('keeps a mission of the right shape and drops anything else', () => {
    const mission = draft()
    expect(cleanMission(JSON.parse(JSON.stringify(mission)), 3)).toEqual(mission)
    expect(cleanMission({ ...mission, cycle: 99, status: 'closed' }, 3)).toMatchObject({ cycle: 3, status: 'draft' })
    expect(cleanMission({ ...mission, instructions: 'none' }, 3)).toBeUndefined()
    expect(cleanMission({ ...mission, instructions: [{ ...mission.instructions[0], overrides: { x: { nested: true } } }] }, 3)).toBeUndefined()
    expect(cleanMission(null, 3)).toBeUndefined()
  })

  it('checks a debrief', () => {
    expect(cleanDebrief({ notes: ' Quiet night. ', hours: 24, people: [{ id: 1, status: 'wounded' }], entities: [] })).toMatchObject({ notes: 'Quiet night.', hours: 24 })
    expect(cleanDebrief({ notes: '', hours: 0, people: [], entities: [] })).toBeUndefined()
    expect(cleanDebrief({ notes: '', hours: 24, people: [{ status: 'KIA' }], entities: [] })).toBeUndefined()
  })
})

describe('the game clock', () => {
  it('moves by hours across days, months and years', () => {
    expect(advanceGameTime('1968-03-01T06:00', 24)).toBe('1968-03-02T06:00')
    expect(advanceGameTime('1968-02-28T20:00', 6)).toBe('1968-02-29T02:00')
    expect(advanceGameTime('1968-12-31T18:00', 12)).toBe('1969-01-01T06:00')
    expect(formatGameTime('1968-03-01T06:00')).toBe('1 Mar 1968, 0600')
    expect(isGameTime('1968-03-01T06:00')).toBe(true)
    expect(isGameTime('1968-02-30T06:00')).toBe(false)
    expect(isGameTime('')).toBe(false)
  })

  it('reads a time of day typed on the 24-hour clock', () => {
    for (const typed of ['0300', '300', '3:00', '03:00', ' 0300h ']) expect(readClockTime(typed)).toBe('03:00')
    expect(readClockTime('1500')).toBe('15:00')
    expect(readClockTime('2359')).toBe('23:59')
    for (const typed of ['3 PM', '2400', '0360', '03:00 AM', 'dawn', '', 3]) expect(readClockTime(typed)).toBeUndefined()
  })
})

describe('the manual loop', () => {
  let dir: string
  let folder: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 12, minute))

  const exportText = (cycle: number, results: string) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","rtbf_tien_giang"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`
  const campResult = '["camp_1_1",[["type","camp"],["grid","04520873"],["spawned",true],["alerted",true],["detected",true],["kia",3],["enemyKilled",1],["contacts",[]]]]'

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-loop-'))
    folder = join(dir, 'Recon.rtbf_tien_giang')
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    service = new MissionService(campaigns, world, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  // A draft with one camp that stands for a world entity, saved and with its mission folder chosen.
  function ready(): void {
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Canal camp', kind: 'camp', side: 'opfor', theater: 1, status: 'active', strength: 'light' } }, { actor: 'human' })
    world.apply(id, { op: 'create', table: 'person', values: { name: 'PO2 Miller', status: 'active' } }, { actor: 'human' })
    const view = service.view(id)!
    const mission = view.mission
    const camp = newInstruction('camp', mission, campaigns.assets(id)!, 'vc', 'localForce')!
    mission.instructions.push({ ...camp, label: 'Canal camp', grid: '0452 0873', entity: 1 })
    expect(service.saveDraft(id, mission, at(1))).toMatchObject({ ok: true })
    expect(service.setFolder(id, 'rtbf_tien_giang', folder)).toMatchObject({ ok: true, folder })
  }

  it('starts with an empty draft for cycle 1 at the profile’s start date', () => {
    const view = service.view(id)!
    expect(view.mission).toMatchObject({ cycle: 1, status: 'draft', map: 'rtbf_tien_giang', instructions: [] })
    expect(view.campaign).toMatchObject({ cycle: 0 })
    expect(isGameTime(view.campaign.gameTime)).toBe(true)
    expect(view.issues.map((i) => i.level)).toContain('error')
  })

  it('will not issue a mission with problems, or without a mission folder', () => {
    expect(service.issue(id)).toMatchObject({ ok: false, message: expect.stringContaining('no instructions yet') })
    world.state(id)
    const mission = service.view(id)!.mission
    mission.instructions.push({ ...newInstruction('camp', mission, campaigns.assets(id)!, 'vc')!, grid: '0452 0873' })
    service.saveDraft(id, mission)
    expect(service.issue(id)).toEqual({ ok: false, message: 'Choose the mission folder for this map, or save rw_import.txt somewhere else.' })
    expect(existsSync(join(folder, 'rw_import.txt'))).toBe(false)
  })

  it('without a mission folder, saves rw_import.txt wherever the user chose, and a copy later', () => {
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Canal camp', kind: 'camp', side: 'opfor', theater: 1, status: 'active', strength: 'light' } }, { actor: 'human' })
    const mission = service.view(id)!.mission
    mission.instructions.push({ ...newInstruction('camp', mission, campaigns.assets(id)!, 'vc')!, grid: '0452 0873', entity: 1 })
    service.saveDraft(id, mission)
    // Never into the mod, and never into a folder that does not exist.
    const mod = join(dir, 'RW_2')
    mkdirSync(mod)
    expect(service.issue(id, at(2), join(mod, 'rw_import.txt'))).toMatchObject({ ok: false, message: expect.stringContaining('never writes to') })
    expect(service.issue(id, at(2), join(dir, 'nowhere', 'rw_import.txt'))).toMatchObject({ ok: false, message: expect.stringContaining('does not exist') })
    expect(service.saveImportCopy(id, join(dir, 'copy.txt'))).toMatchObject({ ok: false, message: 'There is no mission in play to save.' })

    const sendTo = join(dir, 'for the host.txt')
    expect(service.issue(id, at(2), sendTo)).toMatchObject({ ok: true, mission: { status: 'issued', cycle: 1 }, folder: undefined })
    const sent = readFileSync(sendTo, 'utf8')
    expect(readImport(sent).doc).toMatchObject({ header: { campaignId: id, cycle: 1 } })
    expect(world.state(id)!.entity[0]!.values.instructionId).toBe('camp_1_1')

    // A copy is the issued file word for word, and changes nothing.
    const copy = join(dir, 'copy.txt')
    expect(service.saveImportCopy(id, copy)).toMatchObject({ ok: true, mission: { status: 'issued', cycle: 1 } })
    expect(readFileSync(copy, 'utf8')).toBe(sent)
  })

  it('refuses a folder that is not a mission folder, and never the mod', () => {
    const empty = join(dir, 'empty')
    mkdirSync(empty)
    expect(service.setFolder(id, 'rtbf_tien_giang', empty)).toEqual({ ok: false, message: 'That folder has no mission.sqm, so it is not a mission folder.' })
    const mod = join(dir, 'RW_2', 'examples')
    mkdirSync(mod, { recursive: true })
    writeFileSync(join(mod, 'mission.sqm'), '')
    expect(service.setFolder(id, 'rtbf_tien_giang', mod)).toMatchObject({ ok: false, message: expect.stringContaining('never writes to') })
  })

  it('starts day 1 at the hour it was planned for, never before the campaign’s clock', () => {
    ready()
    const clock = service.view(id)!.campaign.gameTime
    expect(clock.endsWith('T06:00')).toBe(true)
    expect(service.saveDraft(id, { ...service.view(id)!.mission, startTime: '03:00' }, at(2))).toMatchObject({ ok: true })
    // 0300 is before the clock's 0600, so the game starts at 0300 the next day, in the weather section too.
    const issued = service.issue(id, at(3))
    const next = advanceGameTime(`${clock.slice(0, 11)}03:00`, 24)
    expect(issued).toMatchObject({ ok: true, mission: { time: next, startTime: '03:00' } })
    // Taken back to a draft and issued again, the same hour gives the same clock.
    expect(service.reopen(id, at(4))).toMatchObject({ ok: true })
    expect(service.issue(id, at(5))).toMatchObject({ ok: true, mission: { time: next } })
    // A later hour the same day is kept on that day.
    expect(startClock('1966-02-01T06:00', '21:30')).toBe('1966-02-01T21:30')
    expect(startClock('1966-02-01T06:00', '06:00')).toBe('1966-02-01T06:00')
    expect(startClock('1966-02-01T06:00', undefined)).toBe('1966-02-01T06:00')
  })

  it('keeps what RW_2 put on the ground when the results are read from the log', () => {
    ready()
    service.issue(id, at(2))
    const spawns = { at: at(3).toISOString(), instructions: [{ id: 'camp_1_1', spawned: 6, remaining: 2, reasons: { cache: 4 } }] }
    expect(service.acceptExport(id, exportText(1, campResult), at(3), spawns)).toMatchObject({ ok: true, mission: { status: 'results', spawns } })
    // A paste of other results keeps what the log found.
    expect(service.acceptExport(id, exportText(1, campResult.replace('["kia",3]', '["kia",4]')), at(4))).toMatchObject({ ok: true, mission: { spawns } })
    // The same results read again from a later log bring the newer spawns.
    const newer = { ...spawns, instructions: [{ id: 'camp_1_1', spawned: 7, remaining: 0, reasons: { cache: 7 } }] }
    const again = service.acceptExport(id, exportText(1, campResult.replace('["kia",3]', '["kia",4]')), at(5), newer)
    expect(again).toMatchObject({ ok: true, message: expect.stringContaining('already saved'), mission: { spawns: newer } })
    // The next day starts with none of its own.
    expect(nextDay(service.view(id)!.mission, undefined, 2).spawns).toBeUndefined()
  })

  it('runs a whole cycle: issue, results, debrief, close', () => {
    ready()
    // Issue: the file is written, the cycle moves and the entity remembers its ID.
    const issued = service.issue(id, at(2))
    expect(issued).toMatchObject({ ok: true, mission: { status: 'issued', cycle: 1 }, campaign: { cycle: 1 }, issues: [] })
    const written = readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8'))
    expect(written.issues).toEqual([])
    expect(written.doc).toMatchObject({ header: { campaignId: id, map: 'rtbf_tien_giang', cycle: 1 }, instructions: [{ type: 'camp', id: 'camp_1_1' }] })
    expect(world.state(id)!.entity[0]!.values.instructionId).toBe('camp_1_1')
    expect(existsSync(join(dir, 'snapshots', id, 'cycle-1-before-issue.sqlite'))).toBe(true)
    expect(service.saveDraft(id, issued.ok ? issued.mission : {})).toMatchObject({ ok: false })

    // Results: wrong ones are refused in plain words, the right one is matched to its instruction and entity.
    expect(service.acceptExport(id, 'hello')).toMatchObject({ ok: false })
    expect(service.acceptExport(id, exportText(2, campResult))).toEqual({ ok: false, message: 'This export is from cycle 2, but cycle 1 is in play.' })
    expect(service.acceptExport(id, exportText(1, '["other_9",[["type","camp"]]]'))).toMatchObject({ ok: false, message: expect.stringContaining('None of the result IDs match') })
    const results = service.acceptExport(id, exportText(1, campResult), at(3))
    expect(results).toMatchObject({ ok: true, mission: { status: 'results' }, pastes: 1 })
    expect(results.ok && results.results).toMatchObject([{ id: 'camp_1_1', label: 'Canal camp', known: true, entity: 1, entityName: 'Canal camp', kia: 3, enemyKilled: 1, detected: true }])
    expect(service.acceptExport(id, exportText(1, campResult))).toEqual({ ok: false, message: 'This is the same export that is already saved.' })
    const later = service.acceptExport(id, exportText(1, campResult.replace('["kia",3]', '["kia",5]')), at(4))
    expect(later).toMatchObject({ ok: true, message: 'This export replaces the one pasted earlier for this cycle.', pastes: 2, results: [{ kia: 5 }] })

    // Debrief: casualties and enemy changes go through the change service; the clock moves; a new draft is ready.
    const before = service.view(id)!.campaign.gameTime
    const closed = service.close(id, { notes: 'Camp hit at dawn.', hours: 48, people: [{ id: 1, status: 'wounded' }], entities: [{ id: 1, status: 'destroyed', strength: 'none' }] }, at(5))
    expect(closed).toMatchObject({ ok: true, mission: { cycle: 2, status: 'draft', instructions: [] }, campaign: { cycle: 1, gameTime: advanceGameTime(before, 48) } })
    const state = world.state(id)!
    expect(state.person[0]!.values.status).toBe('wounded')
    expect(state.entity[0]!.values).toMatchObject({ status: 'destroyed', strength: 'none' })
    const log = world.events(id).map((e) => e.summary)
    expect(log).toContain('Mission for cycle 1 issued: 1 instructions written to rw_import.txt for rtbf_tien_giang.')
    expect(log.at(-1)).toMatch(/^Cycle 1 closed\. 48 hours pass; it is now /)
    expect(world.events(id).find((e) => e.summary.startsWith('Person "PO2 Miller"'))).toMatchObject({ reason: 'Debrief, cycle 1.', actor: 'human' })
  })

  describe('the tasking the mission was built to', () => {
    // A mission with one task for the team: destroy a cache.
    function withTask(): void {
      const briefing = new BriefingStore(campaigns)
      const now = at(0).toISOString()
      briefing.addMission(id, { kind: 'leads', cycle: 0, missionType: 'raid', target: 'Canal cache', summary: 'Destroy it.', status: 'accepted', createdAt: now, updatedAt: now })
      const mission = service.view(id)!.mission
      mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Canal cache', grid: '0460 0880' })
      expect(service.saveDraft(id, mission, at(1))).toMatchObject({ ok: true })
      expect(service.setFolder(id, 'rtbf_tien_giang', folder)).toMatchObject({ ok: true })
      expect(service.issue(id, at(2))).toMatchObject({ ok: true })
    }
    const destroyResult = (status: string, progress: string) =>
      `["destroy_1_1",[["type","destroy"],["status","${status}"],["progress",${progress}],["grid","04600880"],["completedBy",""],["completedAt",[]],["kia",0]]]`
    const debrief = { notes: '', hours: 24, people: [], entities: [] }
    const item = () => new BriefingStore(campaigns).get(id).missions[0]!

    it('is complete when the game confirmed every task done', () => {
      withTask()
      service.acceptExport(id, exportText(1, destroyResult('completed', '[1,1]')), at(3))
      expect(service.close(id, debrief, at(4))).toMatchObject({ ok: true, message: 'The lead is complete.' })
      expect(item()).toMatchObject({ status: 'complete', response: 'Completed in cycle 1.' })
      expect(service.lastUnfinished(id)).toBeUndefined()
    })

    it('is closed as unfinished otherwise, with what is left kept for the follow-up', () => {
      withTask()
      service.acceptExport(id, exportText(1, destroyResult('spawned', '[0,1]')), at(3))
      expect(service.close(id, debrief, at(4))).toMatchObject({ ok: true, message: 'The lead was not finished, so the NILO will follow up with the next mission.' })
      // Closed, so it no longer takes up the briefing officer's room for a new one.
      expect(item()).toMatchObject({ status: 'cancelled', response: 'Not finished in cycle 1: Find and destroy the target in grid square 0408: not done. The NILO will follow up.' })
      expect(service.lastUnfinished(id)).toEqual({ cycle: 1, unfinished: ['Find and destroy the target in grid square 0408: not done.'] })
    })

    it('a patrol with no lead behind it leaves the lead alone, needs no task of its own and is followed up by nothing (the user, 2026-12-04)', () => {
      const briefing = new BriefingStore(campaigns)
      const now = at(0).toISOString()
      briefing.addMission(id, { kind: 'leads', cycle: 0, missionType: 'raid', target: 'Canal cache', summary: 'Destroy it.', status: 'open', createdAt: now, updatedAt: now })
      const mission = { ...service.view(id)!.mission, missionType: 'patrol' }
      mission.instructions.push({ ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Patrol on the dike path', grid: '0460 0880' })
      expect(service.saveDraft(id, mission, at(1))).toMatchObject({ ok: true, mission: { missionType: 'patrol' } })
      // Nothing to choose while on patrol, and a foot patrol alone breaks no rule: observing and reporting is the task.
      expect(service.view(id)!.choice).toMatchObject({ selected: false, wanted: 0 })
      expect(service.view(id)!.issues.filter((i) => /no task of its own/.test(i.message))).toEqual([])
      expect(service.setFolder(id, 'rtbf_tien_giang', folder)).toMatchObject({ ok: true })
      expect(service.issue(id, at(2))).toMatchObject({ ok: true })
      const closed = service.close(id, debrief, at(4))
      expect(closed).toMatchObject({ ok: true })
      expect(closed).not.toHaveProperty('message')
      expect(item()).toMatchObject({ status: 'open' })
      expect(service.lastUnfinished(id)).toBeUndefined()
    })

    it('keeps where the team went in from its debrief, and counts a landing point used again (the user, 2026-12-04)', () => {
      const run = (grid: string, t: number) => {
        const mission = { ...service.view(id)!.mission, missionType: 'patrol' }
        mission.instructions.push({ ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Patrol on the dike path', grid: '0460 0880' })
        expect(service.saveDraft(id, mission, at(t))).toMatchObject({ ok: true })
        expect(service.setFolder(id, 'rtbf_tien_giang', folder)).toMatchObject({ ok: true })
        expect(service.issue(id, at(t + 1))).toMatchObject({ ok: true })
        expect(service.close(id, { ...debrief, answers: { insertionPoints: { rows: [{ method: 'UH-1', grid, time: '0530H' }] } } }, at(t + 2))).toMatchObject({ ok: true })
      }
      run('0452 1873', 1)
      expect(service.habitsFor(id)).toEqual({ missions: 1, places: [], patterns: [] })
      run('0455 1870', 5)
      const habits = service.habitsFor(id, ['rtbf_tien_giang'])
      expect(habits.missions).toBe(2)
      expect(habits.places.map((p) => p.uses.map((u) => [u.use, u.method, u.timeOfDay]))).toEqual([
        [
          ['in', 'UH-1', 'first light'],
          ['in', 'UH-1', 'first light']
        ]
      ])
      expect(service.habitsFor(id, ['rtbf_u_minh_forest']).missions).toBe(0)
    })

    // A lead is judged at the first cycle of the team's mission in hand, so issuing the mission, its next day, or
    // another team's mission (each takes a cycle of its own) never makes a lead the plan was built to go stale before
    // the team can select it.
    it('a lead live when the mission is planned can still be selected after it is issued and on its next day', async () => {
      const store = new BriefingStore(campaigns)
      const api = briefingApi({
        campaign: (cid) => campaigns.get(cid),
        get: (cid) => store.get(cid),
        leadCycle: (cid) => service.leadCycle(cid),
        addReport: (cid, r) => store.addReport(cid, r),
        addMission: (cid, m) => store.addMission(cid, m),
        updateMission: (cid, mid, change) => store.updateMission(cid, mid, change),
        remove: (cid, kind, mid) => store.remove(cid, kind, mid)
      })
      // Two cycles have gone by (a mission with a night out), so the next mission is cycle 3.
      campaigns.withDb(id, (db) => db.prepare('UPDATE campaign SET cycle = 2').run())
      const now = at(0).toISOString()
      const lead = (target: string, cycle: number, expiresCycle: number) => store.addMission(id, { kind: 'leads', cycle, missionType: 'raid', target, summary: 'x', expiresCycle, status: 'open', createdAt: now, updatedAt: now })
      lead('Old lead', 0, 2)
      lead('Last cycle', 1, 3)
      expect(service.leadCycle(id)).toBe(3)
      // The old one would end before this mission goes out, so it is already stale; the other is offered.
      const offered = async () => {
        const b = await api.getBriefing(id)
        return b.ok ? b.briefing.missions.filter((m) => isActive(m, b.briefing.leadCycle)).map((m) => m.target) : []
      }
      {
        expect(await offered()).toEqual(['Last cycle'])
        // Issued: the campaign moves on to cycle 3. Then a night out: day 2 is cycle 4. The lead is still live.
        const mission = service.view(id)!.mission
        mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Canal cache', grid: '0460 0880' })
        service.saveDraft(id, mission, at(1))
        service.setFolder(id, 'rtbf_tien_giang', folder)
        expect(service.issue(id, at(2))).toMatchObject({ ok: true, mission: { cycle: 3 }, campaign: { cycle: 3 } })
        expect(service.leadCycle(id)).toBe(3)
        expect(await offered()).toEqual(['Last cycle'])
        service.acceptExport(id, exportText(3, destroyResult('spawned', '[0,1]')).replace('destroy_1_1', 'destroy_3_1'), at(3))
        expect(service.remainOvernight(id, { people: [], hours: 12 }, at(4))).toMatchObject({ ok: true, mission: { cycle: 4, firstCycle: 3 } })
        expect(service.issue(id, at(5))).toMatchObject({ ok: true, campaign: { cycle: 4 } })
        const picked = store.get(id).missions.find((m) => m.target === 'Last cycle')!
        expect(await api.respondToMission(id, picked.id, 'accepted')).toMatchObject({ ok: true })
        // Once the mission closes, the next one is judged at its own cycle, where the lead would have gone stale.
        service.acceptExport(id, exportText(4, destroyResult('spawned', '[0,1]')).replace('destroy_1_1', 'destroy_3_1'), at(6))
        service.close(id, debrief, at(7))
        expect(service.leadCycle(id)).toBe(5)
      }
    })

    it('is unfinished when no results came back at all', () => {
      withTask()
      service.close(id, debrief, at(4))
      expect(item().status).toBe('cancelled')
      expect(service.lastUnfinished(id)!.unfinished).toEqual(['Find and destroy the target in grid square 0408: no result from the game.'])
    })
  })

  describe('who goes out', () => {
    // Two squads: Alpha with two men, Bravo with one; one man of Alpha is wounded, one in Bravo was killed earlier.
    function squads(): void {
      const add = (table: 'team' | 'person', values: Record<string, unknown>) => world.apply(id, { op: 'create', table, values }, { actor: 'human' })
      add('team', { name: 'Alpha Squad', status: 'active' })
      add('team', { name: 'Bravo Squad', status: 'active' })
      add('team', { name: 'Old Squad', status: 'disbanded' })
      add('person', { name: 'Miller', rank: 'PO2', team: 1, status: 'active' })
      add('person', { name: 'Hale', rank: 'PO1', team: 1, status: 'wounded' })
      add('person', { name: 'Ruiz', rank: 'PO3', team: 2, status: 'active' })
      add('person', { name: 'Dunn', rank: 'SN', team: 2, status: 'KIA' })
    }

    it('is one active team and the people who go, checked against the task organization', () => {
      squads()
      expect(service.setParty(id, 1, [1, 2], at(1))).toMatchObject({ ok: true, mission: { team: 1, party: [1, 2] } })
      // Someone from another team can be attached.
      expect(service.setParty(id, 1, [1, 3])).toMatchObject({ ok: true, mission: { party: [1, 3] } })
      expect(service.setParty(id, 3, [1])).toEqual({ ok: false, message: 'Choose one of your active teams.' })
      expect(service.setParty(id, 1, [])).toEqual({ ok: false, message: 'Tick at least one person who is going.' })
      expect(service.setParty(id, 1, [99])).toEqual({ ok: false, message: 'One of those people is not in the task organization.' })
      expect(service.setParty(id, 1, [4])).toEqual({ ok: false, message: 'Dunn is KIA and cannot go.' })
      // Alpha's mission is now under way in the draft, so the app is working as Alpha.
      expect(service.setParty(id, 2, [3])).toEqual({ ok: false, message: 'You are working as Alpha Squad. Switch teams at the top of the window to send another.' })
      expect(service.setParty(id, 'x', [1])).toEqual({ ok: false, message: 'Choose a team and who is going.' })
    })

    it('takes pilots and boat crews of a support team as in support, never as a team of its own', () => {
      squads()
      const add = (table: 'team' | 'person', values: Record<string, unknown>) => world.apply(id, { op: 'create', table, values }, { actor: 'human' })
      add('team', { name: 'Kingbee Flight', status: 'active', kind: 'support' })
      add('person', { name: 'Ward', rank: 'CPT', role: 'Pilot, Kingbee 2', team: 4, status: 'active' })
      // A support team is not one the user works as or sends out.
      expect(service.setWorkingTeam(id, 4)).toEqual({ ok: false, message: 'Choose one of your active teams.' })
      expect(service.setParty(id, 4, [5])).toEqual({ ok: false, message: 'Choose one of your active teams.' })
      expect(service.view(id)!.teams.map((t) => t.name)).toEqual(['Alpha Squad', 'Bravo Squad'])
      expect(service.setParty(id, 1, [1], at(1), [5])).toMatchObject({ ok: true, mission: { team: 1, party: [1], support: [5] } })
      expect(service.setParty(id, 1, [1, 5], at(1), [5])).toEqual({ ok: false, message: 'Ward cannot both go with the team and be in support.' })
      expect(service.setParty(id, 1, [1], at(1), [4])).toEqual({ ok: false, message: 'Dunn is KIA and cannot go.' })
      const mission = service.view(id)!.mission
      mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Cache', grid: '0460 0880' })
      service.saveDraft(id, mission, at(2))
      expect(service.view(id)!.mission).toMatchObject({ party: [1], support: [5] })
      service.setFolder(id, 'rtbf_tien_giang', folder)
      service.issue(id, at(3))
      expect(world.events(id).find((e) => e.summary.startsWith('Mission for cycle 1 issued'))!.summary).toContain('Alpha Squad goes: PO2 Miller. In support: CPT Ward.')
      service.acceptExport(id, exportText(1, '["destroy_1_1",[["type","destroy"],["status","destroyed"],["progress",[1,1]],["grid","04600880"],["completedBy",""],["completedAt",[]],["kia",0]]]'), at(5))
      service.close(id, { notes: '', hours: 24, people: [{ id: 5, status: 'wounded' }], entities: [] }, at(6))
      expect(service.view(id)!.afterAction).toMatchObject({ party: [{ name: 'PO2 Miller', status: 'active' }], support: [{ name: 'CPT Ward', status: 'wounded', role: 'Pilot, Kingbee 2' }] })
      // The next mission starts with no one in support, and taking everyone out of support clears it.
      service.setParty(id, 1, [1], at(7), [5])
      expect(service.view(id)!.mission.support).toEqual([5])
      service.setParty(id, 1, [1], at(8), [])
      expect(service.view(id)!.mission.support).toBeUndefined()
    })

    it('can be corrected after the session, is named in the Duty Log, and is kept on the after action report', () => {
      squads()
      service.setParty(id, 1, [1, 2], at(1))
      const mission = service.view(id)!.mission
      mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Cache', grid: '0460 0880' })
      service.saveDraft(id, mission, at(2))
      // Saving the draft keeps who goes.
      expect(service.view(id)!.mission).toMatchObject({ team: 1, party: [1, 2] })
      service.setFolder(id, 'rtbf_tien_giang', folder)
      service.issue(id, at(3))
      expect(world.events(id).find((e) => e.summary.startsWith('Mission for cycle 1 issued'))!.summary).toContain('Alpha Squad goes: PO2 Miller, PO1 Hale.')
      // Hale did not make the session.
      expect(service.setParty(id, 1, [1], at(4))).toMatchObject({ ok: true, mission: { status: 'issued', party: [1] } })
      service.acceptExport(id, exportText(1, '["destroy_1_1",[["type","destroy"],["status","destroyed"],["progress",[1,1]],["grid","04600880"],["completedBy",""],["completedAt",[]],["kia",0]]]'), at(5))
      service.close(id, { notes: '', hours: 24, people: [{ id: 1, status: 'wounded' }], entities: [] }, at(6))
      expect(service.view(id)!.afterAction).toMatchObject({ team: 'Alpha Squad', party: [{ name: 'PO2 Miller', status: 'wounded' }] })
      // Once the mission is closed there is no one to send.
      expect(service.view(id)!.mission.team).toBeUndefined()
    })

    it('is carried into the next day of a mission', () => {
      squads()
      service.setParty(id, 2, [3], at(1))
      const mission = service.view(id)!.mission
      mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Cache', grid: '0460 0880' })
      service.saveDraft(id, mission, at(2))
      service.setFolder(id, 'rtbf_tien_giang', folder)
      service.issue(id, at(3))
      service.acceptExport(id, exportText(1, '["destroy_1_1",[["type","destroy"],["status","spawned"],["progress",[0,1]],["grid","04600880"],["completedBy",""],["completedAt",[]],["kia",0]]]'), at(4))
      service.remainOvernight(id, { people: [], hours: 12 }, at(5))
      expect(service.view(id)!.mission).toMatchObject({ day: 2, team: 2, party: [3] })
    })
  })

  describe('two teams playing on different nights', () => {
    const cache = (cycle: number, id: string, status: string) => exportText(cycle, `["${id}",[["type","destroy"],["status","${status}"],["progress",[${status === 'destroyed' ? 1 : 0},1]],["grid","04600880"],["completedBy",""],["completedAt",[]],["kia",0]]]`)
    let folderB: string

    // Two squads, each with one man and its own copy of the Arma mission.
    function twoTeams(): void {
      const add = (table: 'team' | 'person', values: Record<string, unknown>) => world.apply(id, { op: 'create', table, values }, { actor: 'human' })
      add('team', { name: 'Alpha Squad', status: 'active' })
      add('team', { name: 'Bravo Squad', status: 'active' })
      add('person', { name: 'Miller', team: 1, status: 'active' })
      add('person', { name: 'Ruiz', team: 2, status: 'active' })
      folderB = join(dir, 'ReconB.rtbf_tien_giang')
      mkdirSync(folderB)
      writeFileSync(join(folderB, 'mission.sqm'), '')
    }
    // Readies and sends the mission of the team being worked as, with one cache to destroy at a grid.
    function send(grid: string, minute: number): number {
      const mission = service.view(id)!.mission
      mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Cache', grid })
      expect(service.saveDraft(id, mission, at(minute))).toMatchObject({ ok: true })
      expect(service.issue(id, at(minute + 1))).toMatchObject({ ok: true })
      return mission.cycle
    }

    it('with one team there is nothing to choose, and with two the user says which', () => {
      world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, { actor: 'human' })
      expect(service.view(id)).toMatchObject({ workingTeam: 1, teams: [{ id: 1, name: 'Alpha Squad', where: 'at base' }] })
      world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo Squad', status: 'active' } }, { actor: 'human' })
      expect(service.view(id)!.workingTeam).toBeUndefined()
      expect(service.setWorkingTeam(id, 2)).toMatchObject({ ok: true, workingTeam: 2 })
      expect(service.setWorkingTeam(id, 9)).toEqual({ ok: false, message: 'Choose one of your active teams.' })
    })

    it('each team has its own mission, folder, days and clock, and comes home at its own time', () => {
      twoTeams()
      const start = service.view(id)!.campaign.gameTime

      // Group A: Alpha goes out and remains overnight.
      service.setWorkingTeam(id, 1)
      service.setParty(id, 1, [1], at(1))
      service.setFolder(id, 'rtbf_tien_giang', folder)
      const a1 = send('0460 0880', 2)
      service.acceptExport(id, cache(a1, `destroy_${a1}_1`, 'spawned'), at(4))
      expect(service.remainOvernight(id, { people: [], hours: 24 }, at(5))).toMatchObject({ ok: true, mission: { team: 1, day: 2 }, time: advanceGameTime(start, 24) })

      // Group B, the next evening in real life: Bravo has its own mission, starting from the campaign's clock.
      expect(service.setWorkingTeam(id, 2)).toMatchObject({ ok: true, mission: { status: 'draft', instructions: [], team: 2 } })
      expect(service.view(id)!.folder).toBeUndefined()
      expect(service.setParty(id, 1, [1])).toEqual({ ok: false, message: 'You are working as Bravo Squad. Switch teams at the top of the window to send another.' })
      service.setParty(id, 2, [2], at(6))
      service.setFolder(id, 'rtbf_tien_giang', folderB)
      const b1 = send('0900 0880', 7)
      expect(b1).not.toBe(a1)
      expect(readImport(readFileSync(join(folderB, 'rw_import.txt'), 'utf8')).doc!.header.cycle).toBe(b1)
      expect(service.view(id)).toMatchObject({ time: advanceGameTime(start, 24), teams: [{ name: 'Alpha Squad', where: 'in the field, day 2 ready' }, { name: 'Bravo Squad', where: 'out, day 1' }] })
      // Alpha's objective is where Bravo must keep clear of, and the other way about.
      expect(service.historyFor(id)!.otherTeams).toEqual(['0460 0880'])
      service.acceptExport(id, cache(b1, `destroy_${b1}_1`, 'spawned'), at(9))
      service.remainOvernight(id, { people: [], hours: 24 }, at(10))

      // Bravo picks up its day 2 three days later and comes home; Alpha is still out.
      const b2 = service.view(id)!.mission.cycle
      service.issue(id, at(11))
      service.acceptExport(id, cache(b2, `destroy_${b1}_1`, 'destroyed'), at(12))
      const bravoHome = service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(13))
      expect(bravoHome).toMatchObject({ ok: true, campaign: { gameTime: advanceGameTime(start, 72) } })
      expect(service.view(id)!.afterAction).toMatchObject({ team: 'Bravo Squad', days: 2, report: { tasks: [{ outcome: 'done' }] } })

      // Alpha, a week later: its day 2 is still its own, a day after its day 1, though the campaign has moved on.
      service.setWorkingTeam(id, 1)
      expect(service.view(id)).toMatchObject({ mission: { team: 1, day: 2, status: 'draft' }, time: advanceGameTime(start, 24), folder, afterAction: undefined })
      const a2 = service.view(id)!.mission.cycle
      expect(service.issue(id, at(14))).toMatchObject({ ok: true })
      const written = readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8')).doc!
      expect(written.header.cycle).toBe(a2)
      expect(written.instructions.map((i) => i.id)).toEqual([`destroy_${a1}_1`])
      service.acceptExport(id, cache(a2, `destroy_${a1}_1`, 'destroyed'), at(15))
      // It comes home behind the campaign's clock, which does not go backwards.
      expect(service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(16))).toMatchObject({ ok: true, campaign: { gameTime: advanceGameTime(start, 72) } })
      expect(service.view(id)!.afterAction).toMatchObject({ team: 'Alpha Squad', days: 2 })
      // Its next mission starts from the campaign's clock: the team has caught up.
      expect(service.view(id)).toMatchObject({ mission: { status: 'draft', team: 1 }, time: advanceGameTime(start, 72) })
    })

    it('a team already out is the one shown, and the other team can then get its own tasking and mission', () => {
      // As a campaign from before teams were told apart: JSAR's mission is out, no team was ever chosen, and the
      // tasking it accepted belongs to no team.
      twoTeams()
      const briefing = new BriefingStore(campaigns)
      const now = at(0).toISOString()
      briefing.addMission(id, { kind: 'leads', cycle: 0, missionType: 'raid', target: 'Way station', summary: 'x', status: 'accepted', createdAt: now, updatedAt: now })
      const mission = service.view(id)!.mission
      mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Cache', grid: '0460 0880' })
      service.saveDraft(id, { ...mission, team: 1, party: [1] }, at(1))
      service.setFolder(id, 'rtbf_tien_giang', folder)
      expect(service.issue(id, at(2))).toMatchObject({ ok: true })
      // The screens show JSAR's mission by name rather than a mission that is no one's.
      expect(service.view(id)).toMatchObject({ workingTeam: 1, mission: { team: 1, status: 'issued' } })
      // The old tasking is now JSAR's, so it no longer counts against the other team.
      expect(briefing.get(id).missions[0]!.team).toBe(1)
      // Switching to Bravo gives it a fresh draft and room for its own tasking.
      expect(service.setWorkingTeam(id, 2)).toMatchObject({ ok: true, workingTeam: 2, activeItems: 0, mission: { status: 'draft', team: 2, instructions: [] } })
      expect(service.setWorkingTeam(id, 1)).toMatchObject({ ok: true, mission: { team: 1, status: 'issued' } })
    })

    it('a tasking is for one team, counted and closed for that team alone', () => {
      twoTeams()
      const briefing = new BriefingStore(campaigns)
      const now = at(0).toISOString()
      const lead = (team: number, target: string) => briefing.addMission(id, { kind: 'leads', cycle: 0, team, missionType: 'raid', target, summary: 'x', status: 'accepted', createdAt: now, updatedAt: now })
      lead(1, 'Canal cache')
      lead(2, 'River cache')
      service.setWorkingTeam(id, 1)
      expect(service.view(id)!.activeItems).toBe(1)
      service.setParty(id, 1, [1], at(1))
      service.setFolder(id, 'rtbf_tien_giang', folder)
      const a1 = send('0460 0880', 2)
      service.acceptExport(id, cache(a1, `destroy_${a1}_1`, 'destroyed'), at(4))
      service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(5))
      const items = briefing.get(id).missions
      expect(items.find((m) => m.team === 1)!.status).toBe('complete')
      expect(items.find((m) => m.team === 2)!.status).toBe('accepted')
    })

    it("counts only the leads on the mission's own map, so a lead on another joined map does not stop new ones", () => {
      twoTeams()
      const briefing = new BriefingStore(campaigns)
      const now = at(0).toISOString()
      service.setWorkingTeam(id, 1)
      const map = service.view(id)!.mission.map
      briefing.addMission(id, { kind: 'leads', cycle: 0, team: 1, missionType: 'raid', target: 'Far cache', map: 'rtbf_some_other_map', summary: 'x', status: 'open', createdAt: now, updatedAt: now })
      expect(service.view(id)!.activeItems).toBe(0)
      briefing.addMission(id, { kind: 'leads', cycle: 0, team: 1, missionType: 'raid', target: 'Near cache', map, summary: 'x', status: 'open', createdAt: now, updatedAt: now })
      expect(service.view(id)!.activeItems).toBe(1)
    })
  })

  describe('a mission over several days', () => {
    const patrol = (kia: number) => `["footPatrol_1_1",[["type","footPatrol"],["spawnCount",1],["detected",true],["kia",${kia}],["enemyKilled",0],["contacts",[]],["groupSize",4]]]`
    const cache = (id: string, status: string, progress: string) => `["${id}",[["type","destroy"],["status","${status}"],["progress",${progress}],["grid","04600880"],["completedBy","Alpha 1-1"],["completedAt",[]],["kia",0]]]`
    const tap = (status: string, tapped: boolean) => `["wiretap_1_1",[["type","wiretap"],["status","${status}"],["progress",[${tapped ? 1 : 0},1]],["grid","04700890"],["completedBy",""],["completedAt",[]],["kia",0],["tapped",${tapped}],["tappedBy","Alpha 1-1"],["tappedAt",[["clock","10:00"],["seconds",1]]]]]`
    const item = () => new BriefingStore(campaigns).get(id).missions[0]!

    // Day 1 of a mission with a cache to destroy, a line to tap and a patrol, with a five-day forecast.
    function dayOne(): void {
      const now = at(0).toISOString()
      new BriefingStore(campaigns).addMission(id, { kind: 'leads', cycle: 0, missionType: 'raid', target: 'Canal', summary: 'Cache and line.', status: 'accepted', createdAt: now, updatedAt: now })
      world.apply(id, { op: 'create', table: 'person', values: { name: 'PO2 Miller', status: 'active' } }, { actor: 'human' })
      const mission = service.view(id)!.mission
      const add = (type: string, label: string, grid: string) => mission.instructions.push({ ...newInstruction(type, mission, campaigns.assets(id)!, 'vc', 'localForce')!, label, grid })
      add('destroy', 'Canal cache', '0460 0880')
      add('wiretap', 'Canal line', '0470 0890')
      add('footPatrol', 'Canal patrol', '0465 0885')
      mission.forecast = [{ weather: 'clear', note: 'Fine.' }, { weather: 'lightrain', note: 'Showers by noon.' }, { weather: 'fog', note: '' }, { weather: 'overcast', note: '' }, { weather: 'thunderstorm', note: '' }]
      mission.brief = { title: 'PLO', sections: [{ heading: '1. SITUATION', body: 'x' }], directorNotes: '', writtenAt: now }
      expect(service.saveDraft(id, mission, at(1))).toMatchObject({ ok: true })
      service.setFolder(id, 'rtbf_tien_giang', folder)
      expect(service.issue(id, at(2))).toMatchObject({ ok: true })
    }

    it('remaining overnight needs the day’s results', () => {
      dayOne()
      expect(service.remainOvernight(id, { people: [], hours: 12 })).toEqual({ ok: false, message: 'Paste the day’s results first. The next day is built from them.' })
    })

    it('makes the next day the same mission: what was done stays done, a wiped-out group is gone, the weather follows the forecast', () => {
      dayOne()
      service.acceptExport(id, exportText(1, [cache('destroy_1_1', 'destroyed', '[1,1]'), tap('spawned', false), patrol(4)].join(',')), at(3))
      const before = service.view(id)!.campaign.gameTime
      const night = service.remainOvernight(id, { people: [{ id: 1, status: 'wounded' }], hours: 24 }, at(4))
      expect(night).toMatchObject({ ok: true, campaign: { cycle: 1, gameTime: advanceGameTime(before, 24) }, time: advanceGameTime(before, 24), mission: { cycle: 2, status: 'draft', day: 2, firstCycle: 1, title: service.view(id)!.mission.title } })
      const next = service.view(id)!.mission
      // Same IDs, so the game knows them again; the cache is sent as destroyed, the line as it was, the patrol not at all.
      const sent = next.instructions.filter((i) => !i.scenery)
      expect(sent.map((i) => [i.id, i.overrides.status])).toEqual([['destroy_1_1', 'destroyed'], ['wiretap_1_1', 'spawned']])
      expect(sent[1]!.overrides.tapped).toBe(false)
      // The cache is kept as a wreck site, and day 2 shows its wreckage where it stood, still smouldering.
      const wreck = world.state(id)!.entity.find((e) => e.values.kind === 'wreck')!
      expect(wreck.values).toMatchObject({ grid: '04600880', layout: 'site', status: 'destroyed', side: 'opfor', instructionId: 'destroy_1_1', destroyedAt: before, how: 'demolition' })
      const scenery = next.instructions.filter((i) => i.scenery)
      expect(scenery).toHaveLength(1)
      expect(scenery[0]).toMatchObject({ type: 'generic', entity: wreck.id, grid: '04600880', faction: '' })
      expect(scenery[0]!.extra.composition).toContain('vn_ground_embers_01')
      // The game is started at the date and time the team's own clock has reached.
      const morning = advanceGameTime(before, 24)
      expect(next.sections.weather).toEqual({ defaultWeather: 'lightrain', defaultDate: morning.slice(0, 10), defaultTime: morning.slice(11) })
      // The order stands, the lead stays accepted, and there is no after action report while the team is out.
      expect(next.brief?.title).toBe('PLO')
      expect(item().status).toBe('accepted')
      expect(service.view(id)!.afterAction).toBeUndefined()
      expect(world.state(id)!.person[0]!.values.status).toBe('wounded')
      expect(world.events(id).at(-1)!.summary).toMatch(/^Day 1 of the mission ended \(cycle 1\); the team remains overnight\. 24 hours pass/)
      // It is a mission the game would load, and the day before counts as a detection for the rules.
      expect(service.view(id)!.issues.filter((i) => i.level === 'error')).toEqual([])
      expect(service.historyFor(id)).toEqual({ playersDetected: true, otherTeams: [], bases: [], builtTo: 'raid', when: { time: '1966-02-02T06:00', maps: ['rtbf_tien_giang'] } })
    })

    it('the team comes home on day 2: one after action report over both days, and the lead is judged on both', () => {
      dayOne()
      service.acceptExport(id, exportText(1, [cache('destroy_1_1', 'destroyed', '[1,1]'), tap('spawned', false), patrol(2)].join(',')), at(3))
      service.remainOvernight(id, { people: [], hours: 12 }, at(4))
      expect(service.issue(id, at(5))).toMatchObject({ ok: true, mission: { cycle: 2, status: 'issued', day: 2 } })
      const written = readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8')).doc!
      expect(written.header.cycle).toBe(2)
      expect(written.instructions.find((i) => i.id === 'destroy_1_1')!.params.get('status')).toBe('destroyed')
      // Day 2: the line is tapped; the cache reports as it was sent, destroyed.
      service.acceptExport(id, exportText(2, [cache('destroy_1_1', 'destroyed', '[1,1]'), tap('retrieved', true), patrol(1)].join(',')), at(6))
      expect(service.close(id, { notes: 'Home.', hours: 48, people: [], entities: [] }, at(7))).toMatchObject({ ok: true, message: 'The lead is complete.' })
      expect(item().status).toBe('complete')
      const report = service.view(id)!.afterAction!
      expect(report).toMatchObject({ cycle: 2, days: 2, report: { enemyKilled: 3 } })
      expect(report.report.tasks.map((t) => [t.name, t.outcome])).toEqual([['Canal cache', 'done'], ['Canal line', 'done']])
      // The next mission starts afresh.
      expect(service.view(id)!.mission).toMatchObject({ cycle: 3, status: 'draft', instructions: [] })
      expect(service.view(id)!.mission.day).toBeUndefined()
    })

    it('the team’s debrief: the form comes with the mission in play, and its answers become spot reports, wreck sites and the record', () => {
      dayOne()
      service.acceptExport(id, exportText(1, [cache('destroy_1_1', 'destroyed', '[1,1]'), tap('spawned', false), patrol(2)].join(',')), at(3))
      const form = service.view(id)!.debrief!
      expect(form.questions.map((q) => q.id)).toEqual(expect.arrayContaining(['enemySeen', 'destroyed', 'detection']))
      // It starts from the cache the team was sent to destroy, and the patrol it never knew of is not in it.
      expect(form.prefill.destroyed).toEqual({ rows: [{ what: 'cache', count: 1, grid: '0460 0880', how: 'demolition', note: 'Canal cache' }] })
      expect(JSON.stringify(form.prefill)).not.toContain('footPatrol')
      const answers = {
        ...form.prefill,
        destroyed: { rows: [{ ...form.prefill.destroyed!.rows![0]!, how: 'airStrike' }, { what: 'boat', count: 2, grid: '0480 0900', how: 'smallArms' }] },
        enemySeen: { rows: [{ size: 'Squad', activity: 'poling sampans north', grid: '0475 0895' }] },
        detection: { choice: 'detected', text: 'Dogs on the far bank.' },
        made: { text: 'not a question' }
      }
      expect(service.close(id, { notes: 'Home.', hours: 24, people: [], entities: [], answers }, at(4))).toMatchObject({ ok: true })
      const state = world.state(id)!
      const wrecks = state.entity.filter((e) => e.values.kind === 'wreck')
      // The cache's wreck site from the results now says how; the boats are a wreck site of their own.
      expect(wrecks.map((w) => [w.values.grid, w.values.how, w.values.remains])).toEqual([
        ['04600880', 'airStrike', ['cache']],
        ['04800900', 'smallArms', ['boat', 'boat']]
      ])
      expect(state.knowledge.map((k) => [k.values.side, k.values.grid, k.values.belief])).toEqual([
        ['blufor', '04750895', 'Enemy seen: Squad, poling sampans north at 0475 0895'],
        ['blufor', '04600880', 'The team destroyed: 1 ammunition or cache at 0460 0880 by air strike: Canal cache'],
        ['blufor', '04800900', 'The team destroyed: 2 boats or sampans at 0480 0900 by small arms']
      ])
      // The answers are kept with the mission, the game master's alone marked.
      const closed = service.operations(id).at(-1)!.mission
      expect(closed.debriefAnswers?.find((a) => a.id === 'detection')).toMatchObject({ answer: 'Detected. Dogs on the far bank.', gameMasterOnly: true })
      expect(closed.debriefAnswers?.some((a) => a.id === 'made')).toBe(false)
      expect(service.view(id)!.debrief).toBeUndefined()
    })

    it('coming home with work left over the days leaves the lead unfinished', () => {
      dayOne()
      service.acceptExport(id, exportText(1, [cache('destroy_1_1', 'destroyed', '[1,1]'), tap('spawned', false)].join(',')), at(3))
      service.remainOvernight(id, { people: [], hours: 12 }, at(4))
      service.issue(id, at(5))
      service.acceptExport(id, exportText(2, [cache('destroy_1_1', 'destroyed', '[1,1]'), tap('engaged', false)].join(',')), at(6))
      service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(7))
      expect(item().status).toBe('cancelled')
      expect(service.lastUnfinished(id)).toEqual({ cycle: 2, unfinished: ['Find the enemy telephone line and tap it in grid square 0408: not done.'] })
    })
  })

  it('a mission in play can go back to a draft, or be abandoned without touching the world', () => {
    ready()
    service.issue(id, at(2))
    expect(service.reopen(id)).toMatchObject({ ok: true, mission: { status: 'draft', cycle: 1 } })
    expect(service.issue(id, at(3))).toMatchObject({ ok: true, mission: { status: 'issued', cycle: 1 } })
    const before = service.view(id)!.campaign.gameTime
    expect(service.voidMission(id, 'Server crashed.', at(4))).toMatchObject({ ok: true, mission: { cycle: 2, status: 'draft' }, campaign: { gameTime: before } })
    expect(world.state(id)!.entity[0]!.values.status).toBe('active')
    expect(world.events(id).at(-1)).toMatchObject({ kind: 'note', reason: 'Server crashed.' })
  })
})

describe('the campaign ID in the mission file', () => {
  // The shape Eden writes for a module and its one changed attribute.
  const sqm = (attribute: string) => `version=54;
class Mission
{
	class Entities
	{
		class Item2
		{
			dataType="Logic";
			type="RW_Core_Module";
			class CustomAttributes
			{${attribute}
			};
		};
	};
};`
  const withId = (id: string) =>
    sqm(`
				class Attribute0
				{
					property="RW_Core_Module_CampaignId";
					expression="_this setVariable ['CampaignId', _value, true];";
					class Value
					{
						class data
						{
							singleType="STRING";
							value="${id}";
						};
					};
				};
				nAttributes=1;`)

  it('is read from the RW Core module', () => {
    expect(missionFileCampaignId(withId('RW_OPERATION_RAMROD_N5X'))).toEqual({ state: 'found', id: 'RW_OPERATION_RAMROD_N5X', set: true })
    // An attribute never changed in Eden is not written, and the mod's default applies.
    expect(missionFileCampaignId(sqm(''))).toEqual({ state: 'found', id: 'RW_Campaign1', set: false })
    expect(missionFileCampaignId('version=54;\nclass Mission {};')).toEqual({ state: 'noCore' })
    expect(missionFileCampaignId('\u0000raP\u0000\u0000binarized')).toEqual({ state: 'unreadable' })
    expect(missionFileCampaignId('')).toEqual({ state: 'unreadable' })
  })

  it('says what to change when it is not this campaign\u2019s', () => {
    expect(campaignIdProblem(missionFileCampaignId(withId('RW_RHINO_ABC')), 'RW_RHINO_ABC')).toBeUndefined()
    expect(campaignIdProblem(missionFileCampaignId(withId('RW_OTHER_XYZ')), 'RW_RHINO_ABC')).toBe(
      'The mission\u2019s RW Core module has Campaign ID "RW_OTHER_XYZ", so the game will refuse this campaign\u2019s file. In Eden, open the RW Core module and set Campaign ID to RW_RHINO_ABC.'.replace(/\u2019/g, "'")
    )
    expect(campaignIdProblem(missionFileCampaignId(sqm('')), 'RW_RHINO_ABC')).toContain('still has its default Campaign ID')
    expect(campaignIdProblem({ state: 'noCore' }, 'RW_RHINO_ABC')).toContain('has no RW Core module')
    // A binarized mission cannot be read, so the app says nothing rather than guess.
    expect(campaignIdProblem({ state: 'unreadable' }, 'RW_RHINO_ABC')).toBeUndefined()
  })
})
