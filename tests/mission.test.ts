import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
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
  type Mission,
  type MissionContext
} from '../src/shared/mission'
import { readImport, writeImport } from '../src/shared/rw2/importDocument'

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
    expect(service.issue(id)).toEqual({ ok: false, message: 'Choose the mission folder for this map first.' })
    expect(existsSync(join(folder, 'rw_import.txt'))).toBe(false)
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
