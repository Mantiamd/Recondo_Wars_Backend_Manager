import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AiService } from '../src/main/aiService'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { SensorWatch } from '../src/main/sensorWatch'
import { MapStore } from '../src/main/storage/mapStore'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { findOpportunitiesRequest } from '../src/shared/aiWorld'
import { buildImport, emptyMission } from '../src/shared/mission'
import { validateImport } from '../src/shared/rw2/importDocument'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance } from '../src/shared/guidance'
import { getProfile } from '../src/shared/profiles'
import { SENSOR_SETTING, SENSOR_SOURCE, sensorHits, sensorReports, type KeptSensor, type SensorStore } from '../src/shared/sensors'
import type { WorldEvent } from '../src/shared/world'

// What a sensor picks up (the user's choice, 30 November 2026): the app works it out from the enemy's moves, 30 m on
// foot and 100 m for vehicles, and every reading goes straight to the S-2 Shop as an intel report.

const MAP = 'rtbf_tien_giang'
const sensor = (over: Partial<KeptSensor> = {}): KeptSensor => ({
  id: 'S3-1',
  map: MAP,
  type: 'gls_sensor_minisid',
  pos: [1005, 2005, 0],
  plantedDate: '1968-03-02',
  plantedTime: '14:20',
  plantedBy: 'PO2 Miller',
  row: '[["id","S3-1"]]',
  cycle: 3,
  since: 10,
  ...over
})
const store = (...sensors: KeptSensor[]): SensorStore => ({ sensors })

let next = 11
const move = (from: string | null, to: string, values: Record<string, unknown> = {}, over: Partial<WorldEvent> = {}): WorldEvent => {
  const after = { name: 'Main force company', kind: 'force', side: 'opfor', map: MAP, grid: to, status: 'active', ...values }
  return {
    id: next++,
    at: '2026-11-30T12:00:00Z',
    cycle: 3,
    kind: from === null ? 'create' : 'update',
    actor: 'llm',
    table: 'entity',
    recordId: 4,
    scope: 'world',
    summary: '',
    reason: '',
    before: from === null ? null : { ...after, grid: from },
    after,
    corrects: null,
    correctedBy: null,
    needsReview: false,
    ...over
  } as WorldEvent
}

describe('what a sensor picks up', () => {
  beforeEach(() => {
    next = 11
  })

  it('picks up men on foot passing within 30 m, with the way they were going', () => {
    // From 300 m south to 300 m north, straight past the sensor at 1005 2005.
    const hits = sensorHits([move('01000170', '01000230')], store(sensor()), 0, [MAP])
    expect(hits).toMatchObject([{ mode: 'foot', metres: 0, heading: 'north' }])
    // 50 m off to the east: too far for men on foot.
    expect(sensorHits([move('01050170', '01050230')], store(sensor()), 0, [MAP])).toEqual([])
  })

  it('picks up vehicles out to 100 m, and nothing that stands still', () => {
    expect(sensorHits([move('01080170', '01080230', { kind: 'route' })], store(sensor()), 0, [MAP])).toMatchObject([{ mode: 'vehicle', metres: 80 }])
    expect(sensorHits([move('01000170', '01000230', { kind: 'camp' })], store(sensor()), 0, [MAP])).toEqual([])
    // Put on the map beside it (a new force arriving) counts, with no heading.
    expect(sensorHits([move(null, '01010201')], store(sensor()), 0, [MAP])).toMatchObject([{ mode: 'foot', metres: 14 }])
    expect(sensorHits([move(null, '01010201')], store(sensor()), 0, [MAP])[0]!.heading).toBeUndefined()
  })

  it('picks up only the enemy, on its own map, while it is in the ground, and each move once', () => {
    const past = move('01000170', '01000230')
    expect(sensorHits([move('01000170', '01000230', { side: 'blufor' })], store(sensor()), 0, [MAP])).toEqual([])
    expect(sensorHits([move('01000170', '01000230', { map: 'rtbf_oscar_eight' })], store(sensor()), 0, [MAP])).toEqual([])
    // An entity with no map is on the only map of a one-map campaign.
    expect(sensorHits([move('01000170', '01000230', { map: '' })], store(sensor()), 0, [MAP])).toHaveLength(1)
    // Before it was planted, after it was lifted, or already read.
    expect(sensorHits([past], store(sensor({ since: past.id })), 0, [MAP])).toEqual([])
    expect(sensorHits([past], store(sensor({ removed: { how: 'recovered', by: '', date: '', time: '', cycle: 3, event: past.id - 1 } })), 0, [MAP])).toEqual([])
    expect(sensorHits([past], store(sensor()), past.id, [MAP])).toEqual([])
    // A move later corrected is not picked up.
    expect(sensorHits([move('01000170', '01000230', {}, { correctedBy: 99 })], store(sensor()), 0, [MAP])).toEqual([])
  })

  it('reports what a seismic sensor can tell, one report per sensor, and never what the enemy is', () => {
    const reports = sensorReports(sensorHits([move('01000170', '01000230'), move('01080230', '01080170', { kind: 'route', name: 'Truck park' })], store(sensor()), 0, [MAP]))
    expect(reports).toEqual([
      {
        source: SENSOR_SOURCE,
        reliability: 'A',
        credibility: 2,
        map: MAP,
        grid: '01000200',
        subject: 'MINISID S3-1: 2 activations (movement on foot, vehicle movement)',
        body: 'MINISID S3-1 at grid 0100 0200 registered 2 activations. Movement on foot about 10 m from the sensor, heading north. Vehicle movement about 80 m from the sensor, heading south.'
      }
    ])
    expect(JSON.stringify(reports)).not.toMatch(/Main force|Truck park|company/)
  })

  it('is a source only the app files under: the briefing officer’s staff may not cite it', () => {
    for (const profile of ['sog', 'seal'] as const) expect(getGuidance(profile).intelSources.some((s) => s.id === SENSOR_SOURCE)).toBe(true)
    const empty = { theater: [], area: [], entity: [], team: [], person: [], knowledge: [] } as never
    const request = findOpportunitiesRequest({ campaign: { name: 'Rhino', cycle: 1, gameTime: '1968-03-01T06:00', blufor: 'SEAL Teams', enemy: 'VC' }, hours: 24, assets: startingCampaignAssets('vc'), state: empty, guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [], room: 1 })
    const text = JSON.stringify(request)
    expect(text).toContain('"agent-net"')
    expect(text).not.toContain(`"${SENSOR_SOURCE}"`)
  })
})

describe('filing the readings', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let briefing: BriefingStore
  let watch: SensorWatch
  let id: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-sensor-watch-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    briefing = new BriefingStore(campaigns)
    watch = new SensorWatch(campaigns, world, briefing)
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('files a report in the S-2 Shop for an enemy moved past a sensor, once', () => {
    const force = world.apply(id, { op: 'create', table: 'entity', values: { name: 'Main force company', kind: 'force', side: 'opfor', theater: 1, map: MAP, grid: '01000170', status: 'active', strength: 'moderate' } }, { actor: 'human' })
    expect(force.ok ? '' : force.message).toBe('')
    const planted = world.events(id).at(-1)!.id
    campaigns.withDb(id, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)').run(SENSOR_SETTING, JSON.stringify(store(sensor({ since: planted })))))
    // Nothing has moved since it was planted.
    expect(watch.sweep(id)).toBe(0)

    world.apply(id, { op: 'update', table: 'entity', id: force.ok ? force.state.entity.at(-1)!.id : 0, values: { grid: '01000230' } }, { actor: 'llm' })
    expect(watch.sweep(id)).toBe(1)
    expect(briefing.get(id).reports).toMatchObject([{ source: SENSOR_SOURCE, reliability: 'A', credibility: 2, map: MAP, grid: '01000200', subject: 'MINISID S3-1: movement on foot' }])
    // Read once: a second look files nothing more.
    expect(watch.sweep(id)).toBe(0)
    expect(briefing.get(id).reports).toHaveLength(1)
  })
})

describe('readings that are not movement', () => {
  beforeEach(() => {
    next = 11
  })

  it('takes a move from a joined map as an arrival, not a line drawn across this map', () => {
    // Each map has its own grid: 0100 0170 on the map to the west is nowhere near this sensor.
    const crossed = move('01000170', '01000900', {}, {})
    crossed.before = { ...crossed.before!, map: 'rtbf_co_chien' }
    expect(sensorHits([crossed], store(sensor()), 0, [MAP, 'rtbf_co_chien'])).toEqual([])
    const arrived = move('05000500', '01010201', {}, {})
    arrived.before = { ...arrived.before!, map: 'rtbf_co_chien' }
    expect(sensorHits([arrived], store(sensor()), 0, [MAP, 'rtbf_co_chien'])).toMatchObject([{ metres: 14 }])
    expect(sensorHits([arrived], store(sensor()), 0, [MAP, 'rtbf_co_chien'])[0]!.heading).toBeUndefined()
  })
})

describe('readings through the app', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let briefing: BriefingStore
  let id: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-sensor-app-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    briefing = new BriefingStore(campaigns)
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function forceAndSensor(): number {
    const force = world.apply(id, { op: 'create', table: 'entity', values: { name: 'Main force company', kind: 'force', side: 'opfor', theater: 1, map: MAP, grid: '01000170', status: 'active', strength: 'moderate' } }, { actor: 'human' })
    if (!force.ok) throw new Error(force.message)
    const planted = world.events(id).at(-1)!.id
    campaigns.withDb(id, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)').run(SENSOR_SETTING, JSON.stringify(store(sensor({ since: planted })))))
    return force.state.entity.at(-1)!.id
  }

  it('files no reading when a move is undone', () => {
    const watch = new SensorWatch(campaigns, world, briefing)
    const force = forceAndSensor()
    const moved = world.apply(id, { op: 'update', table: 'entity', id: force, values: { grid: '01000230' } }, { actor: 'llm' })
    if (!moved.ok) throw new Error(moved.message)
    expect(watch.sweep(id)).toBe(1)
    // The game master undoes the move: the force goes back the way it came, on paper only.
    expect(world.correct(id, moved.event.id, { actor: 'human', reason: 'Wrong grid.' })).toMatchObject({ ok: true })
    expect(watch.sweep(id)).toBe(0)
    expect(briefing.get(id).reports).toHaveLength(1)
  })

  it('files a reading when an approved proposal moves the enemy past a sensor', () => {
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    const ai = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => ({}) as never, describeError: (e) => (e as Error).message }, maps)
    const force = forceAndSensor()
    const change = { op: 'update', table: 'entity', id: force, values: { grid: '01000230' } }
    const proposal = campaigns.withDb(id, (db) =>
      Number(db.prepare("INSERT INTO proposal (run_id, cycle, at, job, change, summary, reason, problem, status) VALUES (0, 0, ?, 'advanceWorld', ?, 'Moves north.', 'Routine.', '', 'pending')").run(new Date().toISOString(), JSON.stringify(change)).lastInsertRowid)
    )
    expect(ai.decide(id, proposal, true, '')).toMatchObject({ ok: true })
    expect(briefing.get(id).reports).toMatchObject([{ source: SENSOR_SOURCE, subject: 'MINISID S3-1: movement on foot' }])
  })
})

describe('the import with sensors in it', () => {
  it('passes RW_2’s own import checks', () => {
    const mission = { ...emptyMission(4, MAP), sensors: '[[["id","S3-1"],["type","gls_sensor_minisid"],["pos",[1000,2000,0.05]],["plantedDate","1968-03-02"],["plantedTime","14:20"],["plantedBy","PO2 Miller"],["plantedByUid","76561190000000042"]]]' }
    const doc = buildImport('RW_TEST', mission)
    expect(doc.settings.has('sensorSystem')).toBe(true)
    expect(validateImport(doc, { campaignId: 'RW_TEST', map: MAP, cycle: 4, worldSize: 10240 }).filter((i) => i.message.toLowerCase().includes('sensor'))).toEqual([])
  })
})
