import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { checkProposal } from '../src/shared/aiJobs'
import { buildImport, emptyMission, newInstruction, nextDay } from '../src/shared/mission'
import { readExport } from '../src/shared/rw2/exportDocument'
import { readImport } from '../src/shared/rw2/importDocument'
import { FIXED_RESULT_IDS } from '../src/shared/rw2/contract'
import { mergeSensors, readSensorStore, SENSOR_SECTION, SENSOR_SETTING, sensorDescription, sensorEntityChanges, sensorRowsFor, sensorsFrom, emptySensors, takesSensors } from '../src/shared/sensors'
import { parseSqf } from '../src/shared/sqf/codec'
import type { WorldState } from '../src/shared/world'

// RW_2's Sensor System (0.9.15): the sensors players plant stay in the ground across missions and teams. The app
// keeps them per map, sends the ones in place back in each import on that map, and shows each as a BLUFOR entity.

const UID = '76561190000000042'
const row = (id: string, x: number, by = 'PO2 Miller', uid = UID) =>
  `[["id","${id}"],["type","gls_sensor_minisid"],["pos",[${x},2000,0.05]],["plantedDate","1968-03-02"],["plantedTime","14:20"],["plantedBy","${by}"],["plantedByUid","${uid}"]]`
const gone = (id: string, how: string) =>
  `[["id","${id}"],["type","gls_sensor_minisid"],["pos",[1000,2000,0.05]],["how","${how}"],["by","PO2 Miller"],["byUid","${UID}"],["date","1968-03-03"],["time","06:10"]]`
const sensorsResult = (inPlace: string[], removed: string[] = []) => `["sensors",[["type","sensorSystem"],["sensors",[${inPlace.join(',')}]],["removed",[${removed.join(',')}]]]]`
const exportDoc = (results: string, cycle = 3, map = 'rtbf_tien_giang') =>
  readExport(`[["header",[["type","export"],["campaignId","RW_TEST"],["map","${map}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`).doc!

describe('reading and keeping sensors', () => {
  it('reads the rows in place and removed, and nothing when the module was not in the session', () => {
    const report = sensorsFrom(exportDoc(sensorsResult([row('S3-1', 1000)], [gone('S2-1', 'recovered')])))!
    expect(report.inPlace.map((r) => [r.id, r.pos])).toEqual([['S3-1', [1000, 2000, 0.05]]])
    expect(report.removed.map((r) => [r.id, r.how, r.by])).toEqual([['S2-1', 'recovered', 'PO2 Miller']])
    expect(sensorsFrom(exportDoc('["camp_3_1",[["type","camp"]]]'))).toBeUndefined()
    // A malformed row is skipped, not the whole result.
    expect(sensorsFrom(exportDoc(sensorsResult(['[["id","S3-9"]]', row('S3-2', 1100)])))!.inPlace.map((r) => r.id)).toEqual(['S3-2'])
  })

  it('merges by ID: other teams’ sensors stay, a moved one moves, a removed one stays removed', () => {
    let store = mergeSensors(emptySensors(), 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([row('S3-1', 1000), row('S3-2', 1100)])))!, 3)
    // Another team's session on the same map that never saw S3-2, with S3-1 rolled a little.
    store = mergeSensors(store, 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([row('S3-1', 1004)]), 4))!, 4)
    expect(store.sensors.map((s) => [s.id, s.pos[0], s.removed?.how])).toEqual([['S3-1', 1004, undefined], ['S3-2', 1100, undefined]])
    // Lifted in one session...
    store = mergeSensors(store, 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([], [gone('S3-1', 'recovered')]), 5))!, 5)
    // ...and a later paste from a session that started before it was lifted cannot put it back.
    store = mergeSensors(store, 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([row('S3-1', 1004)]), 6))!, 6)
    expect(store.sensors.find((s) => s.id === 'S3-1')).toMatchObject({ removed: { how: 'recovered', cycle: 5 }, row: '' })
    expect(sensorRowsFor(store, 'rtbf_tien_giang')).toHaveLength(1)
    expect(sensorRowsFor(store, 'RTBF_TIEN_GIANG')).toHaveLength(1)
    expect(sensorRowsFor(store, 'rtbf_oscar_eight')).toEqual([])
  })

  it('sends each row back exactly as RW_2 reported it, the planter’s UID included', () => {
    const store = mergeSensors(emptySensors(), 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([row('S3-1', 1000)])))!, 3)
    expect(sensorRowsFor(store, 'rtbf_tien_giang')).toEqual([parseSqf(row('S3-1', 1000))])
    expect(readSensorStore(JSON.stringify(store))).toEqual(store)
    expect(readSensorStore('not json')).toEqual(emptySensors())
    const mission = { ...emptyMission(4, 'rtbf_tien_giang'), sensors: `[${row('S3-1', 1000)}]` }
    const settings = buildImport('RW_TEST', mission).settings
    if (takesSensors()) expect(settings.get(SENSOR_SECTION)?.get('sensors')).toEqual([parseSqf(row('S3-1', 1000))])
    else expect(settings.has(SENSOR_SECTION)).toBe(false)
    // The next day is stamped afresh when it is issued, never carried from the day before.
    expect(nextDay({ ...mission, status: 'results' }, undefined).sensors).toBeUndefined()
  })

  it('is a result RW_2 always reports, not one the import forgot', () => {
    expect(FIXED_RESULT_IDS).toContain('sensors')
  })
})

describe('sensors as BLUFOR entities', () => {
  const state = (entities: WorldState['entity'] = []): WorldState => ({ theater: [{ id: 1, values: { name: 'Delta', status: 'active', maps: ['rtbf_tien_giang'] } }], area: [], entity: entities, team: [], person: [], knowledge: [] }) as unknown as WorldState

  it('makes one per sensor, in the players’ words and never with the UID', () => {
    const store = mergeSensors(emptySensors(), 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([row('S3-1', 1000), row('S3-2', 1100, 'zeus', '')])))!, 3)
    const changes = sensorEntityChanges(state(), store, 'rtbf_tien_giang')
    expect(changes).toMatchObject([
      { op: 'create', values: { name: 'MINISID S3-1', kind: 'sensor', side: 'blufor', theater: 1, map: 'rtbf_tien_giang', grid: '01000200', status: 'active', instructionId: 'S3-1', description: 'Planted by PO2 Miller on 1968-03-02 14:20.' } },
      { op: 'create', values: { name: 'MINISID S3-2', description: 'Planted by the game master on 1968-03-02 14:20.' } }
    ])
    expect(JSON.stringify(changes)).not.toContain(UID)
  })

  it('marks a recovered or destroyed one, and makes none for one planted and lifted in one session', () => {
    let store = mergeSensors(emptySensors(), 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([row('S3-1', 1000)])))!, 3)
    const had = { id: 7, values: { name: 'MINISID S3-1', kind: 'sensor', side: 'blufor', theater: 1, map: 'rtbf_tien_giang', grid: '01000200', status: 'active', instructionId: 'S3-1', description: sensorDescription(store.sensors[0]!) } }
    expect(sensorEntityChanges(state([had] as never), store, 'rtbf_tien_giang')).toEqual([])
    store = mergeSensors(store, 'rtbf_tien_giang', sensorsFrom(exportDoc(sensorsResult([], [gone('S3-1', 'destroyed'), gone('S4-1', 'recovered')]), 4))!, 4)
    expect(sensorEntityChanges(state([had] as never), store, 'rtbf_tien_giang')).toEqual([
      { op: 'update', table: 'entity', id: 7, values: { grid: '01000200', status: 'destroyed', description: 'Planted by PO2 Miller on 1968-03-02 14:20. Destroyed on 1968-03-03 06:10.' } }
    ])
  })

  it('is never proposed or changed by an AI job', () => {
    const sensor = { id: 7, values: { name: 'MINISID S3-1', kind: 'sensor', side: 'blufor', theater: 1, map: 'rtbf_tien_giang', grid: '01000200', status: 'active' } }
    const data = { state: state([sensor] as never), events: [] } as never
    const campaign = { maps: ['rtbf_tien_giang'], cycle: 3 }
    expect(checkProposal({ action: 'update_entity', entityId: 7, status: 'destroyed', reason: 'Found by a patrol.' } as never, data, campaign, 'rtbf_tien_giang').problem).toMatch(/your own side/)
    expect(checkProposal({ action: 'add_entity', name: 'Sensor', kind: 'sensor', reason: 'x' } as never, data, campaign, 'rtbf_tien_giang').problem).toMatch(/kept by the app/)
  })
})

describe('sensors through the mission loop', () => {
  let dir: string
  let folder: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 12, minute))
  const exportText = (cycle: number, results: string) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","rtbf_tien_giang"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`
  const campResult = (cycle: number) => `["camp_${cycle}_1",[["type","camp"],["grid","04520873"],["spawned",true],["kia",0],["contacts",[]]]]`

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-sensors-'))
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

  it('keeps what an export reports and sends it back in the next mission’s import', () => {
    draftCamp()
    expect(service.issue(id, at(1))).toMatchObject({ ok: true })
    // The first import has no sensors to send.
    expect(readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8')).doc!.settings.has(SENSOR_SECTION)).toBe(false)

    expect(service.acceptExport(id, exportText(1, `${campResult(1)},${sensorsResult([row('S1-1', 1000)])}`), at(2))).toMatchObject({ ok: true })
    const sensor = world.state(id)!.entity.find((e) => e.values.kind === 'sensor')
    expect(sensor?.values).toMatchObject({ name: 'MINISID S1-1', side: 'blufor', grid: '01000200', status: 'active', instructionId: 'S1-1' })
    expect(service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(3))).toMatchObject({ ok: true })

    draftCamp()
    const issued = service.issue(id, at(4))
    expect(issued).toMatchObject({ ok: true, mission: { cycle: 2 } })
    const doc = readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8')).doc!
    if (takesSensors()) {
      expect(doc.settings.get(SENSOR_SECTION)?.get('sensors')).toEqual([parseSqf(row('S1-1', 1000))])
      expect(issued.ok && issued.mission.sensors).toBeTruthy()
    }

    // The UID goes back to the game, and nowhere else: not on the entity, not in the history.
    expect(JSON.stringify(world.state(id))).not.toContain(UID)
    expect(JSON.stringify(world.events(id))).not.toContain(UID)
    const kept = campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting WHERE key = ?').get(SENSOR_SETTING) as { value: string }).value)
    expect(kept).toContain(UID)

    // Recovered in the second mission: marked so, and not sent again.
    expect(service.acceptExport(id, exportText(2, `${campResult(2)},${sensorsResult([], [gone('S1-1', 'recovered')])}`), at(5))).toMatchObject({ ok: true })
    expect(world.state(id)!.entity.find((e) => e.values.kind === 'sensor')?.values).toMatchObject({ status: 'withdrawn', description: 'Planted by PO2 Miller on 1968-03-02 14:20. Recovered by PO2 Miller on 1968-03-03 06:10.' })
    expect(service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(6))).toMatchObject({ ok: true })
    draftCamp()
    expect(service.issue(id, at(7))).toMatchObject({ ok: true })
    expect(readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8')).doc!.settings.has(SENSOR_SECTION)).toBe(false)
  })

  it('changes nothing when the export has no sensors result', () => {
    draftCamp()
    service.issue(id, at(1))
    service.acceptExport(id, exportText(1, campResult(1)), at(2))
    expect(world.state(id)!.entity.some((e) => e.values.kind === 'sensor')).toBe(false)
    expect(campaigns.withDb(id, (db) => db.prepare('SELECT value FROM setting WHERE key = ?').get(SENSOR_SETTING))).toBeUndefined()
  })
})
