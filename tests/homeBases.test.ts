import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { draftToMission, type DraftReply } from '../src/shared/aiDraft'
import { checkProposal, type ProposedChange } from '../src/shared/aiJobs'
import { checkSetup } from '../src/shared/aiSetup'
import { afterActionReport } from '../src/shared/afterAction'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { BASE_CLEARANCE, baseChangesFromResults, baseNews, baseZones, gridsOf, homeBaseChanges, insideBase, outOfBases, readHomeBases, takeHomeBases } from '../src/shared/homeBases'
import { emptyMission, newInstruction } from '../src/shared/mission'
import { ruleIssues } from '../src/shared/rules'
import { checkExport, readExport } from '../src/shared/rw2/exportDocument'
import { applyChange, defaultTheater, emptyWorldData, type WorldData } from '../src/shared/world'

const MAP = 'rtbf_tien_giang'
const campaign = { name: 'Test', maps: [MAP], cycle: 1 }
const now = new Date('2026-11-24T12:00:00Z')

// The export of a base mission with no import loaded: two Home Bases, one with an intel turn-in object.
const baseExport = (map = MAP, rows = 'both') =>
  `[["header",[["type","export"],["campaignId",""],["map","${map}"],["cycle",-1],["formatVersion",1]]],["rwVersion","0.9.1"],["results",[${[
    rows !== 'none' ? '["FOB_Main",[["type","homeBase"],["grid","0489 0029"],["turnInRadius",50],["exclusionRadius",500],["height",50],["referenceObject","intelDesk"],["hasIntelTurnIn",true],["itemsTotal",0],["turnIns",[]]]]' : '',
    rows === 'both' ? '["06100150",[["type","homeBase"],["grid","06100150"],["turnInRadius",50],["exclusionRadius",500],["height",50],["referenceObject",""],["hasIntelTurnIn",false]]]' : '',
    '["weather",[["type","weather"],["weather","clear"]]]'
  ]
    .filter(Boolean)
    .join(',')}]]]`

const world = (): WorldData => defaultTheater(emptyWorldData(), campaign, now)!.data
const apply = (data: WorldData, changes: ReturnType<typeof homeBaseChanges>) => changes.reduce((d, c) => applyChange(d, campaign, c, { actor: 'human' }, now).data, data)

describe('reading the base mission’s export', () => {
  it('finds each Home Base, its grid and whether it has an intel turn-in', () => {
    const read = readHomeBases(baseExport(), ['RTBF_Tien_Giang'])
    expect(read).toEqual({
      map: 'RTBF_Tien_Giang',
      bases: [
        { id: 'FOB_Main', grid: '04890029', hasIntelTurnIn: true },
        { id: '06100150', grid: '06100150', hasIntelTurnIn: false }
      ]
    })
  })

  it('says what is wrong: another map, no Home Base, or not an export', () => {
    expect(readHomeBases(baseExport('rtbf_oscar_eight'), [MAP])).toMatchObject({ problem: expect.stringContaining('rtbf_oscar_eight') })
    expect(readHomeBases(baseExport(MAP, 'none'), [MAP])).toMatchObject({ problem: expect.stringContaining('no Home Base') })
    expect(readHomeBases('hello', [MAP])).toHaveProperty('problem')
    expect(readHomeBases('', [MAP])).toHaveProperty('problem')
  })
})

describe('keeping the bases', () => {
  it('adds each as a BLUFOR base, moves one that moved, withdraws one gone, and leaves bases typed by hand alone', () => {
    let data = world()
    data = applyChange(data, campaign, { op: 'create', table: 'entity', values: { name: 'Typed by hand', kind: 'base', side: 'blufor', theater: 1, map: MAP, grid: '09000900', status: 'active' } }, { actor: 'human' }, now).data
    const first = takeHomeBases(baseExport(), [MAP], data.state)
    if ('problem' in first) throw new Error(first.problem)
    expect(first.changes).toHaveLength(2)
    data = apply(data, first.changes)
    const bases = data.state.entity.filter((e) => e.values.kind === 'base')
    expect(bases.map((b) => [b.values.name, b.values.side, b.values.grid, b.values.instructionId, b.values.status])).toEqual([
      ['Typed by hand', 'blufor', '09000900', '', 'active'],
      ['FOB Main', 'blufor', '04890029', 'FOB_Main', 'active'],
      ['Home Base 06100150', 'blufor', '06100150', '06100150', 'active']
    ])
    // The same export again changes nothing; a name the user gave is kept.
    data = applyChange(data, campaign, { op: 'update', table: 'entity', id: bases[1]!.id, values: { name: 'Firebase' } }, { actor: 'human' }, now).data
    expect(homeBaseChanges(data.state, MAP, first.bases)).toEqual([])
    // The main base moved and the outpost is gone.
    const moved = homeBaseChanges(data.state, MAP, [{ id: 'FOB_Main', grid: '05000050', hasIntelTurnIn: true }])
    data = apply(data, moved)
    const after = data.state.entity.filter((e) => e.values.kind === 'base')
    expect(after.map((b) => [b.values.name, b.values.grid, b.values.status])).toEqual([
      ['Typed by hand', '09000900', 'active'],
      ['Firebase', '05000050', 'active'],
      ['Home Base 06100150', '06100150', 'withdrawn']
    ])
    expect(baseZones(data.state, MAP).map((z) => z.name)).toEqual(['Typed by hand', 'Firebase'])
  })
})

describe('the bases in a mission’s results', () => {
  const main = { id: 'FOB_Main', grid: '04890029', hasIntelTurnIn: true }
  const outpost = { id: 'Outpost', grid: '06100150', hasIntelTurnIn: false }
  const take = (data: WorldData, bases: (typeof main)[], severalTeams = false) => {
    const changes = baseChangesFromResults(data.state, () => data.events, MAP, bases, severalTeams)
    return { changes, data: changes.reduce((d, c) => applyChange(d, campaign, c, { actor: 'app' }, now).data, data) }
  }
  const mark = (data: WorldData, status: string) => applyChange(data, campaign, { op: 'update', table: 'entity', id: data.state.entity[0]!.id, values: { status } }, { actor: 'human' }, now).data
  const standing = (data: WorldData) => baseZones(data.state, MAP).map((z) => [z.name, z.grid])

  it('adds, moves and withdraws them, and brings back one the app withdrew', () => {
    const first = take(world(), [main, outpost])
    expect(baseNews(first.changes)).toBe('Home bases brought up to date from these results: 2 added.')
    expect(take(first.data, [main, outpost]).changes).toEqual([])
    const second = take(first.data, [{ ...main, grid: '05000050' }])
    expect(baseNews(second.changes)).toBe('Home bases brought up to date from these results: 1 moved or back in use, 1 withdrawn.')
    expect(standing(second.data)).toEqual([['FOB Main', '05000050']])
    expect(standing(take(second.data, [main, outpost]).data)).toEqual([['FOB Main', '04890029'], ['Outpost', '06100150']])
  })

  it('changes nothing when the results report no Home Base', () => {
    const { data } = take(world(), [main])
    expect(take(data, []).changes).toEqual([])
    expect(baseNews([])).toBe('')
  })

  it('never undoes a base someone marked destroyed or withdrawn, whether it is still in the mission, moved or gone', () => {
    for (const status of ['destroyed', 'withdrawn']) {
      const data = mark(take(world(), [main]).data, status)
      expect(take(data, [main]).changes, status).toEqual([])
      expect(take(data, [{ ...main, grid: '05000050' }]).changes, status).toEqual([])
      expect(take(data, [outpost]).data.state.entity[0]!.values.status, status).toBe(status)
    }
  })

  it('withdraws nothing while the campaign has several teams, whose missions may hold different bases', () => {
    const { data } = take(world(), [main])
    expect(standing(take(data, [outpost], true).data)).toEqual([['FOB Main', '04890029'], ['Outpost', '06100150']])
  })

  it('does not add a second base on one typed in by hand', () => {
    const typed = applyChange(world(), campaign, { op: 'create', table: 'entity', values: { name: 'Typed by hand', kind: 'base', side: 'blufor', theater: 1, map: MAP, grid: '04950029', status: 'active' } }, { actor: 'human' }, now).data
    expect(take(typed, [main]).changes).toEqual([])
    expect(standing(take(typed, [{ ...main, grid: '05200029' }]).data)).toEqual([['Typed by hand', '04950029'], ['FOB Main', '05200029']])
  })
})

describe('the bases through the mission service', () => {
  let dir: string
  let campaigns: CampaignStore
  let worldStore: WorldStore
  let missions: MissionService
  let id: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-bases-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    worldStore = new WorldStore(campaigns)
    missions = new MissionService(campaigns, worldStore, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Bases', profileId: 'seal', aggressorId: 'nva_vc', maps: [MAP] }).id
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('keeps them with the results, says so, and leaves the history to the app', () => {
    const draft = emptyMission(1, MAP)
    draft.instructions.push({ ...newInstruction('camp', draft, startingCampaignAssets('nva_vc'), 'vc', 'localForce')!, label: 'Camp', grid: '05100029' })
    expect(missions.saveDraft(id, draft)).toMatchObject({ ok: true })
    expect(missions.issue(id, now, join(dir, 'rw_import.txt'))).toMatchObject({ ok: true })
    const { cycle, instructions } = missions.view(id)!.mission
    const camp = `["${instructions[0]!.id}",[["type","camp"],["status","spawned"],["grid","05100029"]]]`
    const results = (extra = '') => baseExport().replace('["campaignId",""]', `["campaignId","${id}"]`).replace('["cycle",-1]', `["cycle",${cycle}]`).replace('["results",[', `["results",[${camp},${extra}`)
    const taken = missions.acceptExport(id, results(), now)
    expect(taken).toMatchObject({ ok: true, mission: { status: 'results' }, message: 'Home bases brought up to date from these results: 2 added.' })
    expect(baseZones(worldStore.state(id)!, MAP).map((z) => z.grid)).toEqual(['04890029', '06100150'])
    expect(worldStore.events(id).filter((e) => e.table === 'entity').map((e) => [e.actor, e.scope])).toEqual([['app', 'blufor'], ['app', 'blufor']])
    // Results given again with the same bases say nothing of them.
    expect(missions.acceptExport(id, results().replace('"clear"', '"rain"'), now)).toMatchObject({ ok: true, message: 'This export replaces the one pasted earlier for this cycle.' })
    expect(worldStore.state(id)!.entity).toHaveLength(2)
  })
})

describe('keeping the enemy away from the bases', () => {
  const zones = [{ name: 'Firebase', grid: '05000050', metres: BASE_CLEARANCE.minMetres }]

  it('measures from the base, and moves a grid straight out past the edge', () => {
    expect(BASE_CLEARANCE.minMetres).toBe(500)
    expect(insideBase('05200050', zones)).toMatchObject({ metres: 200 })
    expect(insideBase('05600050', zones)).toBeUndefined()
    const out = outOfBases('05200050', zones, 30)!
    expect(out.slice(4)).toBe('0050')
    expect(insideBase(out, zones)).toBeUndefined()
    expect(Number(out.slice(0, 4)) * 10).toBeGreaterThanOrEqual(5000 + 530)
  })

  it('keeps a moved grid on the map, going round the base when straight out would leave it', () => {
    // A base 150 m from the south edge, and a site just south of it.
    const edge = [{ name: 'Firebase', grid: '05000015', metres: 500 }]
    const out = outOfBases('05000005', edge, 0, 10240)!
    const [x, y] = [Number(out.slice(0, 4)) * 10, Number(out.slice(4)) * 10]
    expect(y).toBeGreaterThanOrEqual(0)
    expect(insideBase(out, edge)).toBeUndefined()
    expect(Math.hypot(x - 5005, y - 155)).toBeGreaterThanOrEqual(500)
    // Nowhere on a map smaller than the ground kept clear.
    expect(outOfBases('00500050', [{ name: 'All of it', grid: '00500050', metres: 900 }], 0, 600)).toBeUndefined()
  })

  it('adds how far out a system puts its men to the distance its grid keeps', () => {
    const mission = emptyMission(1, MAP)
    const assets = startingCampaignAssets('nva_vc')
    // An area patrol 700 m out walks up to 300 m from its grid: 400 m from the base.
    const patrol = { ...newInstruction('areaPatrol', mission, assets, 'vc', '')!, grid: '05700050' }
    expect(ruleIssues([patrol], 'sog', { playersDetected: true, bases: zones }).map((i) => i.message).filter((m) => m.includes('Firebase'))).toEqual([expect.stringContaining('men up to 300 m out')])
    expect(ruleIssues([{ ...patrol, grid: '05900050' }], 'sog', { playersDetected: true, bases: zones }).filter((i) => i.message.includes('Firebase'))).toEqual([])
  })

  it('measures where things are put and where routes start and stop, never their way or their target', () => {
    // Static Defense: each gun.
    expect(gridsOf({ type: 'staticDefense', grid: '', extra: { sites: '[["09000900",90,"gun"],["09100900",90,"gun"]]' } })).toEqual(['09000900', '09100900'])
    // A mortar's target is not where it is.
    expect(gridsOf({ type: 'mobileMortar', grid: '01000100', overrides: { targetGrid: '05000050' } })).toEqual(['01000100'])
    // A convoy given a start: only the start; its waypoints and end may pass a base.
    expect(gridsOf({ type: 'convoy', grid: '01000100', overrides: { startGrid: '02000200', endGrid: '03000300' }, extra: { poiGrid: '["04000400"]' } })).toEqual(['02000200'])
    // With no start it begins on the road nearest its grid; from the map edge, nowhere near.
    expect(gridsOf({ type: 'convoy', grid: '01000100', overrides: { endGrid: 'edge' } })).toEqual(['01000100'])
    expect(gridsOf({ type: 'boatRoute', grid: '01000100', overrides: { startGrid: 'edge' }, extra: { waypointGrids: '["04000400"]' } })).toEqual([])
    // A supply line: where its legs set out and where it stashes or drops, not its anchor grid or its way.
    const stages = '[[["type","truck"],["from","edge"],["to","06000600"],["waypointGrids",["07000700"]]],[["type","stash"],["grid","06000600"]],[["type","carry"],["from","06000600"],["waypointGrids",["07100710"]]],[["type","drop"],["grid","08000800"]]]'
    expect(gridsOf({ type: 'logisticsRoute', grid: '01000100', extra: { stages } }).sort()).toEqual(['06000600', '08000800'])
  })

  it('is a rule the mission check flags, for enemy systems and not for civilians', () => {
    const mission = emptyMission(1, MAP)
    const assets = startingCampaignAssets('nva_vc')
    const camp = { ...newInstruction('camp', mission, assets, 'vc', '')!, grid: '05100050' }
    const civilians = { ...newInstruction('civilianActivity', mission, assets, '', '')!, grid: '05000060' }
    const mortar = { ...newInstruction('mobileMortar', mission, assets, 'vc', '')!, grid: '06000050', overrides: { targetGrid: '05000050' } }
    const issues = ruleIssues([camp, civilians, mortar], 'sog', { playersDetected: true, bases: zones })
    expect(issues.map((i) => i.message).filter((m) => m.includes('Firebase'))).toEqual([expect.stringContaining('camp_1_1: 05100050 is 100 m from Firebase')])
  })

  it('moves a drafted site out, lets a convoy pass by, and leaves out one that starts inside', () => {
    const reply: DraftReply = {
      title: 'T',
      concept: 'C',
      instructions: [
        { system: 'destroy', name: 'Cache', grid: '05100050', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r' },
        { system: 'convoy', name: 'Convoy', grid: '02000200', targetGrid: null, startGrid: 'edge', endGrid: 'edge', waypoints: ['02000200', '05000070'], faction: 'vc', tier: null, entityId: null, reason: 'r' },
        { system: 'convoy', name: 'Convoy from the base', grid: '02000200', targetGrid: null, startGrid: '05000080', endGrid: 'edge', waypoints: ['02000200'], faction: 'vc', tier: null, entityId: null, reason: 'r' },
        { system: 'staticDefense', name: 'Guns', grid: '', sites: ['05000080', '09000900'], targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r' }
      ]
    }
    const { mission, dropped } = draftToMission(reply, emptyMission(1, MAP), startingCampaignAssets('nva_vc'), world().state, 'sog', { playersDetected: true, bases: zones })
    expect(mission.instructions.map((i) => i.label)).toEqual(['Cache', 'Convoy', 'Guns'])
    // Out past the base, its cleared ground and the patrols the mod puts round a target (up to 400 m).
    expect(insideBase(mission.instructions[0]!.grid, zones.map((z) => ({ ...z, metres: z.metres + 400 })))).toBeUndefined()
    expect(mission.instructions[2]!.extra.sites).not.toContain('05000080')
    expect(dropped).toEqual([expect.stringContaining('Cache: moved from 05100050'), expect.stringContaining('Convoy from the base: left out'), expect.stringContaining('1 gun site(s) inside')])
  })

  it('is not moved back into a base by the move that keeps it off roads and water', () => {
    const reply: DraftReply = { title: 'T', concept: 'C', instructions: [{ system: 'destroy', name: 'Cache', grid: '05100050', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r' }] }
    // A clear-ground lookup that always answers the base's own centre.
    const clearSpot = () => ({ pos: [5005, 505] as [number, number], grid: '05000050', moved: 250 })
    const { mission, dropped } = draftToMission(reply, emptyMission(1, MAP), startingCampaignAssets('nva_vc'), world().state, 'sog', { playersDetected: true, bases: zones }, { clearSpot })
    expect(mission.instructions.map((i) => i.label)).toEqual(['Cache'])
    expect(insideBase(mission.instructions[0]!.grid, zones)).toBeUndefined()
    expect(dropped).toContainEqual(expect.stringContaining('inside a base of the players, so it stays'))
  })

  it('refuses an enemy entity proposed inside a base, by the world job or at setup', () => {
    const data = apply(world(), homeBaseChanges(world().state, MAP, [{ id: 'FOB_Main', grid: '05000050', hasIntelTurnIn: false }]))
    const blank = { entityId: null, name: 'Camp', kind: 'camp', areaId: null, grid: '05100050', description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }
    const proposal = (p: Partial<ProposedChange>) => checkProposal({ ...blank, action: 'add_entity', reason: 'r', ...p }, data, campaign, MAP)
    expect(proposal({}).problem).toContain('base of the players')
    expect(proposal({ grid: '07000050' }).problem).toBeUndefined()
    const setup = checkSetup({ summary: '', areas: [], entities: [{ name: 'Camp', kind: 'camp', grid: '05100050', strength: 'light', number: 0, faction: 'vc', tier: '', description: '', areaName: '', reason: 'r' }] }, data, campaign, MAP)
    expect(setup[0]!.problem).toContain('base of the players')
  })
})

describe('Home Base rows in a mission’s export', () => {
  it('are not called results the import never asked for', () => {
    const doc = readExport(baseExport().replace('["cycle",-1]', '["cycle",3]').replace('["campaignId",""]', '["campaignId","RW_Test"]')).doc!
    const check = checkExport(doc, { campaignId: 'RW_Test', map: MAP, cycle: 3, instructionIds: ['camp_3_1'] })
    expect(check.unexpected).toEqual([])
  })

  it('nor is an Intel Turn-In of their own, which reports a row of its own when not attached to a base', () => {
    const doc = readExport(
      `[["header",[["type","export"],["campaignId","RW_Test"],["map","${MAP}"],["cycle",3],["formatVersion",1]]],["results",[["camp_3_1",[["type","camp"],["status","pending"]]],["HUB_IT_Table",[["type","intelTurnIn"],["grid","04890029"],["itemsTotal",0],["turnIns",[]]]]]]]`
    ).doc!
    const check = checkExport(doc, { campaignId: 'RW_Test', map: MAP, cycle: 3, instructionIds: ['camp_3_1'] })
    expect(check.unexpected).toEqual([])
    expect(check.issues).toEqual([])
  })

  it('still bring what was turned in at the base to the after action report', () => {
    const doc = readExport(
      `[["header",[["type","export"],["campaignId","X"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[["FOB_Main",[["type","homeBase"],["grid","04890029"],["hasIntelTurnIn",true],["itemsTotal",2],["turnIns",[[["player","Miller"],["group","Alpha"],["items",[["rw_document",2]]],["photographs",[]]]]]]]]]]`
    ).doc!
    expect(afterActionReport(emptyMission(1, MAP), doc).broughtBack).toEqual([expect.stringContaining('Miller (Alpha) turned in 2 captured documents')])
  })
})
