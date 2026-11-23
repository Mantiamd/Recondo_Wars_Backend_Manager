import { beforeEach, describe, expect, it } from 'vitest'
import { roadsideWrecks } from '../src/shared/aftermath'
import { AI_ENTITY_KINDS, checkProposal, type ProposedChange } from '../src/shared/aiJobs'
import { compositionById, type CompositionObject } from '../src/shared/compositions'
import { emptyMission, type Mission, type MissionInstruction } from '../src/shared/mission'
import { readExport } from '../src/shared/rw2/exportDocument'
import { remainsOfWreck, wreckScenery, wreckSitesFrom, type RoadsidePlacer } from '../src/shared/wreckSites'
import { applyChange, cleanValues, defaultTheater, emptyWorldData, type WorldData, type WorldRecord } from '../src/shared/world'

const MAP = 'rtbf_tien_giang'
const campaign = { name: 'Test', maps: [MAP], cycle: 3 }
const now = new Date('2026-11-22T12:00:00Z')
const DAY = '1968-03-01T06:00'

const ins = (type: string, id: string, grid: string, more: Partial<MissionInstruction> = {}): MissionInstruction => ({ type, id, label: '', entity: null, faction: 'nva', tier: '', grid, overrides: {}, extra: {}, ...more })
const missionOf = (...instructions: MissionInstruction[]): Mission => ({ ...emptyMission(3, MAP), instructions, time: DAY })
const exportOf = (results: string) => readExport(`[["header",[["type","export"],["campaignId","C"],["map","${MAP}"],["cycle",3],["formatVersion",1]]],["results",[${results}]]]`).doc!
const loss = (grid: string) => `[["kind","loss"],["clock","10:00"],["seconds",5],["grid","${grid}"]]`
const seen = (grid: string) => `[["kind","detected"],["clock","09:00"],["seconds",1],["grid","${grid}"]]`

let data: WorldData
beforeEach(() => {
  data = defaultTheater(emptyWorldData(), campaign, now)!.data
  data = applyChange(data, campaign, { op: 'create', table: 'entity', values: { name: 'Refuel point', kind: 'installation', side: 'opfor', theater: 1, status: 'active' } }, { actor: 'human' }, now).data
})
const sites = (mission: Mission, results: string) => wreckSitesFrom(mission, exportOf(results), { state: data.state, time: DAY })
// Keeps a drafted site as the change service would, and returns the record.
const keep = (values: Record<string, unknown>): WorldRecord => {
  const done = applyChange(data, campaign, { op: 'create', table: 'entity', values }, { actor: 'app' }, now)
  data = done.data
  return data.state.entity.at(-1)!
}

describe('wreck sites from a day’s results', () => {
  it('an objective destroyed on a composition: the whole site, from the composition', () => {
    const mission = missionOf(ins('destroy', 'destroy_3_1', '04600880', { label: 'Refuel point', entity: 1, composition: 'nva/vehicles/refuel_point' }))
    const [site, ...rest] = sites(mission, `["destroy_3_1",[["type","destroy"],["status","destroyed"],["grid","04600880"]]]`)
    expect(rest).toEqual([])
    expect(site!.values).toMatchObject({
      name: 'Wreckage of Refuel point',
      kind: 'wreck',
      side: 'opfor',
      theater: 1,
      map: MAP,
      grid: '04600880',
      status: 'destroyed',
      faction: 'nva',
      instructionId: 'destroy_3_1',
      destroyedAt: DAY,
      how: 'demolition',
      layout: 'site',
      composition: 'nva/vehicles/refuel_point',
      radius: compositionById('nva/vehicles/refuel_point')!.radius,
      from: 1
    })
    // It is a record the change service takes as it is.
    expect(cleanValues('entity', site!.values, data.state, [MAP])).toHaveProperty('values')
    const record = keep(site!.values)
    expect(remainsOfWreck(record).map((r) => r.what)).toEqual(expect.arrayContaining(['fuelTruck', 'repairTruck']))
  })

  it('an objective on the mod’s own site: its target (the mod’s default is an ammunition box)', () => {
    const mission = missionOf(ins('destroy', 'destroy_3_1', '04600880', { overrides: { targetClass: 'vn_o_wheeled_z157_ammo' } }), ins('destroy', 'destroy_3_2', '04700880'))
    const both = sites(mission, `["destroy_3_1",[["status","destroyed"]]],["destroy_3_2",[["status","destroyed"]]]`)
    expect(both.map((s) => s.values.remains)).toEqual([['ammoTruck'], ['cache']])
    expect(both.map((s) => s.values.radius)).toEqual([15, 15])
  })

  it('an objective not destroyed, or already a wreck site from an earlier day, leaves nothing new', () => {
    const mission = missionOf(ins('destroy', 'destroy_3_1', '04600880'))
    expect(sites(mission, `["destroy_3_1",[["status","engaged"]]]`)).toEqual([])
    keep(sites(mission, `["destroy_3_1",[["status","destroyed"]]]`)[0]!.values)
    expect(sites(mission, `["destroy_3_1",[["status","destroyed"]]]`)).toEqual([])
  })

  it('a convoy’s lost vehicles: beside the road at the grids where it lost them, one site per grid', () => {
    const mission = missionOf(ins('convoy', 'convoy_3_1', '05000900', { label: 'Night convoy', overrides: { vehicleClassnames: ['vn_o_wheeled_z157_fuel', 'vn_o_wheeled_z157_02'] } }))
    const found = sites(mission, `["convoy_3_1",[["type","convoy"],["vehiclesLost",3],["kia",4],["contacts",[${seen('05100900')},${loss('05200910')},${loss('05300920')}]]]]`)
    expect(found.map((s) => [s.values.grid, s.values.remains, s.values.layout, s.values.how])).toEqual([
      ['05200910', ['fuelTruck', 'fuelTruck'], 'roadside', 'unknown'],
      ['05300920', ['cargoTruck'], 'roadside', 'unknown']
    ])
    expect(found[0]!.values.description).toBe('Lost from Night convoy (cycle 3): 2 fuel trucks.')
  })

  it('with no loss grid, a convoy’s wrecks go at its own grid; one that lost nothing leaves nothing', () => {
    const mission = missionOf(ins('convoy', 'convoy_3_1', '05000900'), ins('convoy', 'convoy_3_2', '06000900'))
    const found = sites(mission, `["convoy_3_1",[["vehiclesLost",1],["contacts",[]]]],["convoy_3_2",[["vehiclesLost",0],["contacts",[${loss('06100900')}]]]]`)
    expect(found.map((s) => [s.values.instructionId, s.values.grid])).toEqual([['convoy_3_1', '05000900']])
  })

  it('a mounted QRF’s and a boat route’s losses', () => {
    const mission = missionOf(ins('mountedQrf', 'mountedQrf_3_1', '05000900', { overrides: { vehicleClassnames: ['vn_o_wheeled_btr40_mg_04'] } }), ins('boatRoute', 'boatRoute_3_1', '07000900'))
    const found = sites(mission, `["mountedQrf_3_1",[["vehiclesLost",1],["contacts",[${loss('05010901')}]]]],["boatRoute_3_1",[["boatsLost",2],["contacts",[${loss('07100900')}]]]]`)
    expect(found.map((s) => s.values.remains)).toEqual([['apc'], ['boat', 'boat']])
  })

  it('a logistics route’s lost trucks and boats at each loss’s grid; porters leave no wreck', () => {
    const mission = missionOf(ins('logisticsRoute', 'logisticsRoute_3_1', '08000900', { overrides: { truckClassnames: ['vn_o_wheeled_z157_01', 'vn_o_wheeled_z157_fuel'] } }))
    const row = (load: number, stageType: string, grid: string) => `[["load",${load}],["stage",1],["stageType","${stageType}"],["grid","${grid}"]]`
    const found = sites(mission, `["logisticsRoute_3_1",[["type","logisticsRoute"],["loadsLost",3],["losses",[${row(1, 'truck', '08100900')},${row(2, 'truck', '08100900')},${row(3, 'carry', '08200900')},${row(4, 'boat', '08300900')}]]]]`)
    expect(found.map((s) => [s.values.grid, s.values.remains])).toEqual([
      ['08100900', ['cargoTruck', 'fuelTruck']],
      ['08300900', ['boat']]
    ])
  })

  it('leaves out scenery, and keeps nothing when the map has no theater (a single mission)', () => {
    const mission = missionOf(ins('generic', 'generic_3_1', '04600880', { scenery: true }))
    expect(sites(mission, `["generic_3_1",[["status","destroyed"]]]`)).toEqual([])
    const elsewhere = { ...missionOf(ins('destroy', 'destroy_3_1', '04600880')), map: 'rtbf_oscar_eight' }
    data = applyChange(data, campaign, { op: 'create', table: 'theater', values: { name: 'Second', status: 'active', maps: [] } }, { actor: 'human' }, now).data
    expect(sites(elsewhere, `["destroy_3_1",[["status","destroyed"]]]`)).toEqual([])
  })
})

describe('the scenery a mission shows for them', () => {
  const site = () =>
    keep({ name: 'Wreckage of Refuel point', kind: 'wreck', side: 'opfor', theater: 1, map: MAP, grid: '04600880', status: 'destroyed', destroyedAt: DAY, how: 'demolition', layout: 'site', composition: 'nva/vehicles/refuel_point', radius: 20 })
  const objects = (i: MissionInstruction) => JSON.parse(i.extra.composition!) as CompositionObject[]

  it('one Generic Composition at the site, with no one there and no task, standing for the wreck site', () => {
    const wreck = site()
    const [scenery, ...rest] = wreckScenery([wreck], missionOf(), '1968-03-02T06:00')
    expect(rest).toEqual([])
    expect(scenery).toMatchObject({ type: 'generic', id: 'generic_3_1', entity: wreck.id, grid: '04600880', faction: '', scenery: true, overrides: { sentryChance: 0, patrolChance: 0 } })
    expect(scenery!.overrides.clearRadius).toBeGreaterThan(10)
    expect(objects(scenery!).map((o) => o[0])).toEqual(expect.arrayContaining(['vn_wheeled_m54_fuel_wreck', 'vn_wheeled_m54_repair_wreck', 'vn_ground_embers_01']))
  })

  it('ages with the game clock and looks the same each time', () => {
    const wreck = site()
    const on = (time: string) => objects(wreckScenery([wreck], missionOf(), time)[0]!)
    expect(on('1968-03-02T06:00')).toEqual(on('1968-03-02T06:00'))
    expect(on('1968-03-03T06:00').some((o) => o[0] === 'vn_ground_embers_01')).toBe(false)
    expect(on('1968-03-10T06:00').some((o) => o[0] === 'Land_vn_elephant_grass_01')).toBe(true)
    const wrecks = (os: CompositionObject[]) => os.filter((o) => o[0].includes('wreck'))
    expect(wrecks(on('1968-03-10T06:00'))).toEqual(wrecks(on('1968-03-02T06:00')))
  })

  it('a wreck beside the road is one Generic Composition per wreck, centred on its own grid', () => {
    const wreck = keep({ name: 'Wrecks beside the route', kind: 'wreck', side: 'opfor', theater: 1, map: MAP, grid: '05000900', status: 'destroyed', destroyedAt: DAY, how: 'unknown', layout: 'roadside', remains: ['cargoTruck', 'fuelTruck'] })
    // A road running east through the loss grid.
    const road = { kind: 'ROAD', data: { width: 6, points: [[0, 9005], [99999, 9005]] } }
    const place: RoadsidePlacer = (losses, how, stage, seed) => roadsideWrecks({ seed, losses, roads: [road], how, stage })
    const laid = wreckScenery([wreck], missionOf(), '1968-03-02T06:00', place)
    expect(laid.map((i) => i.label)).toEqual(['Wrecks beside the route (1)', 'Wrecks beside the route (2)'])
    expect(new Set(laid.map((i) => i.id)).size).toBe(2)
    for (const i of laid) {
      // Off the road: the grid square's northing is at least 12 m from the road at y = 9005.
      const north = Number(i.grid.slice(4)) * 10 + 5
      expect(Math.abs(north - 9005)).toBeGreaterThanOrEqual(5)
      const wreckObject = objects(i).find((o) => o[0].includes('wreck'))!
      expect(Math.abs(north + wreckObject[1][1] - 9005)).toBeGreaterThanOrEqual(12 - 0.01)
      expect(objects(i).some((o) => o[0].startsWith('land_vn_embers_t_'))).toBe(false)
    }
  })

  it('a site with nothing left to show, or no grid, gives no scenery', () => {
    const empty = keep({ name: 'Nothing', kind: 'wreck', side: 'opfor', theater: 1, map: MAP, grid: '04600880', status: 'destroyed', destroyedAt: DAY, layout: 'site', remains: [] })
    const nowhere = keep({ name: 'Nowhere', kind: 'wreck', side: 'opfor', theater: 1, status: 'destroyed', destroyedAt: DAY, layout: 'site', remains: ['hut'] })
    expect(wreckScenery([empty, nowhere], missionOf(), DAY)).toEqual([])
  })
})

describe('wreck sites in the world', () => {
  it('their fields are left empty on any other kind of entity', () => {
    const cleaned = cleanValues('entity', { name: 'Camp', kind: 'camp', side: 'opfor', theater: 1, status: 'active', remains: ['hut'], destroyedAt: DAY, how: 'fire' }, data.state, [MAP])
    expect(cleaned).toMatchObject({ values: { remains: [], destroyedAt: '', how: '' } })
  })

  it('a list may be typed with commas, and a time must be a game time', () => {
    const wreck = (more: Record<string, unknown>) => cleanValues('entity', { name: 'W', kind: 'wreck', side: 'opfor', theater: 1, status: 'destroyed', ...more }, data.state, [MAP])
    expect(wreck({ remains: 'cargoTruck, hut ,, cache' })).toMatchObject({ values: { remains: ['cargoTruck', 'hut', 'cache'] } })
    expect(wreck({ destroyedAt: '1 March 1968' })).toEqual({ problem: 'Destroyed at must be a game time, such as 1968-03-01T06:00.' })
  })

  it('the AI may not propose one, nor change one', () => {
    const blank = { entityId: null, name: null, kind: null, areaId: null, grid: null, description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }
    const check = (p: Partial<ProposedChange>) => checkProposal({ ...blank, reason: 'r', ...p } as ProposedChange, data, campaign, MAP)
    expect(AI_ENTITY_KINDS).not.toContain('wreck')
    expect(check({ action: 'add_entity', name: 'Wrecks', kind: 'wreck' }).problem).toMatch(/kept by the app/)
    const wreck = keep({ name: 'W', kind: 'wreck', side: 'opfor', theater: 1, status: 'destroyed', layout: 'site', remains: ['hut'] })
    expect(check({ action: 'update_entity', entityId: wreck.id, description: 'Cleared away.' }).problem).toMatch(/Wrecks stay/)
  })
})
