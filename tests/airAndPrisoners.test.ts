import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { afterActionReport, airKillsFrom, mergeReports, prisonersFrom, prisonersTaken, taskingOutcome } from '../src/shared/afterAction'
import { debriefPrefill, questionsFor } from '../src/shared/debrief'
import { emptyMission, resultRows, type Mission, type MissionInstruction } from '../src/shared/mission'
import { checkExport, readExport } from '../src/shared/rw2/exportDocument'
import registry from '../src/shared/rw2/registry.json'
import { wreckSitesFrom } from '../src/shared/wreckSites'
import { defaultTheater, emptyWorldData } from '../src/shared/world'

// RW_2 0.9.19's two fixed results, in the shapes the RW_2 side built: air (what the players' aircraft killed and
// destroyed of what RW_2 placed) and prisoners (enemy soldiers brought into a base handcuffed and alive).
const MAP = 'rtbf_tien_giang'
const DAY = '1968-03-01T06:00'
const ins = (type: string, id: string, grid: string, more: Partial<MissionInstruction> = {}): MissionInstruction => ({ type, id, label: '', entity: null, faction: 'nva', tier: '', grid, overrides: {}, extra: {}, ...more })
const mission: Mission = {
  ...emptyMission(3, MAP),
  time: DAY,
  instructions: [
    ins('convoy', 'convoy_3_1', '04600880', { label: 'Supply column', overrides: { vehicleClassnames: ['vn_o_wheeled_z157_01'] } }),
    ins('destroy', 'destroy_3_1', '05000900', { label: 'Fuel dump' }),
    ins('footPatrol', 'footPatrol_3_1', '05200920', { label: 'Trail watchers' }),
    ins('civilianActivity', 'village_3_1', '05400940', { label: 'Hamlet' })
  ]
}
const loss = (grid: string) => `[["kind","loss"],["clock","10:00"],["seconds",5],["grid","${grid}"]]`
const AIR =
  '["air",[["men",[[["from","convoy_3_1"],["count",4],["by",["Hawk 2-1"]]],[["from","radio"],["count",2],["by",[]]],[["from","village_3_1"],["count",1],["by",["Hawk 2-2"]]]]],' +
  '["destroyed",[[["from","convoy_3_1"],["class","vn_o_wheeled_z157_01"],["grid","04600880"],["seconds",5321],["aircraft","vn_b_air_f4c_cas"],["by","Hawk 2-1"]],' +
  '[["from","convoy_3_1"],["class","vn_o_wheeled_z157_01"],["grid","04600880"],["seconds",5330],["aircraft","vn_b_air_f4c_cas"],["by",""]],' +
  '[["from","destroy_3_1"],["class","Land_vn_fuel_tank"],["grid","05000900"],["seconds",5400],["aircraft","vn_b_air_f4c_cas"],["by","Hawk 2-1"]]]]]]'
const PRISONERS =
  '["prisoners",[["prisoners",[[["class","vn_o_men_nva_01"],["side","east"],["from","footPatrol_3_1"],["takenGrid","05200920"],["base","HB_1"],["broughtAt",1234],["by","Alpha 1-1"]],' +
  '[["class","vn_c_men_01"],["side","civ"],["from",""],["takenGrid",""],["base","HB_1"],["broughtAt",1300],["by",""]]]]]]'
const RESULTS = [
  `["convoy_3_1",[["type","convoy"],["vehiclesLost",2],["kia",4],["contacts",[${loss('04600880')}]]]]`,
  '["destroy_3_1",[["type","destroy"],["status","destroyed"],["progress",[1,1]],["grid","05000900"]]]',
  '["footPatrol_3_1",[["type","footPatrol"],["kia",0],["groupSize",4]]]',
  AIR,
  PRISONERS
]
const exportOf = (results: string[]) => readExport(`[["header",[["type","export"],["campaignId","C"],["map","${MAP}"],["cycle",3],["formatVersion",1]]],["results",[${results.join(',')}]]]`).doc!

describe('RW_2 air and prisoners results', () => {
  it('are fixed results the registry knows', () => {
    expect(registry.fixedResultIds).toEqual(expect.arrayContaining(['air', 'prisoners']))
  })

  it('are read row by row, civilians left out of the prisoners', () => {
    const doc = exportOf(RESULTS)
    expect(prisonersFrom(doc)).toEqual([{ grid: '05200920', by: 'Alpha 1-1' }])
    const air = airKillsFrom(doc)
    expect(air.men.map((m) => [m.from, m.count])).toEqual([['convoy_3_1', 4], ['radio', 2], ['village_3_1', 1]])
    expect(air.destroyed).toHaveLength(3)
    expect(prisonersFrom(exportOf([]))).toEqual([])
    expect(airKillsFrom(exportOf([]))).toEqual({ men: [], destroyed: [] })
  })

  it('go into the after action report as counts and kinds of thing, never the systems or classnames', () => {
    const report = afterActionReport(mission, exportOf(RESULTS))
    expect(report.prisonersBrought).toBe(1)
    expect(report.prisoners).toEqual(['An enemy soldier taken at 05200920 was brought into base by Alpha 1-1.'])
    expect(report.air).toEqual([
      'Air support (Hawk 2-1) killed 6 enemy soldiers.',
      'Air support (Hawk 2-2) killed 1 civilian.',
      expect.stringMatching(/^Air support \(Hawk 2-1\) destroyed 2 trucks, /)
    ])
    const text = JSON.stringify(report)
    for (const secret of ['convoy_3_1', 'radio', 'footPatrol', 'vn_o_wheeled', 'vn_o_men_nva', 'vn_b_air', 'Supply column', 'Trail watchers', 'HB_1']) expect(text).not.toContain(secret)
    // Days add up.
    expect(mergeReports([report, report]).prisonersBrought).toBe(2)
  })

  it('a prisoner snatch is complete on the game’s count; the debrief starts from it', () => {
    const report = afterActionReport(mission, exportOf(RESULTS))
    expect(taskingOutcome(mission, report, { prisoners: report.prisonersBrought ?? 0 }).complete).toBe(true)
    const questions = questionsFor('sog')
    expect(debriefPrefill(questions, mission, exportOf(RESULTS), report).prisoners).toEqual({ counts: { brought: 1 } })
    const none = afterActionReport(mission, exportOf(RESULTS.slice(0, 3)))
    expect(debriefPrefill(questions, mission, exportOf(RESULTS.slice(0, 3)), none).prisoners).toBeUndefined()
  })

  it('wrecks left by aircraft are air strikes; the rest stay as they were', () => {
    const state = defaultTheater(emptyWorldData(), { name: 'Test', maps: [MAP], cycle: 3 }, new Date('2026-11-22T12:00:00Z'))!.data.state
    const hows = (results: string[]) => Object.fromEntries(wreckSitesFrom(mission, exportOf(results), { state, time: DAY }).map((w) => [w.values.instructionId, w.values.how]))
    expect(hows(RESULTS)).toEqual({ convoy_3_1: 'airStrike', destroy_3_1: 'airStrike' })
    expect(hows(RESULTS.slice(0, 3))).toEqual({ convoy_3_1: 'unknown', destroy_3_1: 'demolition' })
  })

  it('the debrief pre-fills a target destroyed from the air as an air strike, so it does not undo the wreck', () => {
    const questions = questionsFor('sog')
    const rows = (results: string[]) => debriefPrefill(questions, mission, exportOf(results), afterActionReport(mission, exportOf(results))).destroyed?.rows
    expect(rows(RESULTS)?.map((r) => r.how)).toEqual(['airStrike'])
    expect(rows(RESULTS.slice(0, 3))?.map((r) => r.how)).toEqual(['demolition'])
  })

  it('an HVT brought back counts as a prisoner, since RW_2 reports him with his objective instead', () => {
    const seal: Mission = { ...mission, instructions: [ins('hvt', 'hvt_3_1', '05600960', { label: 'The paymaster' })] }
    const doc = exportOf(['["hvt_3_1",[["type","hvt"],["status","captured"],["progress",[1,1]],["hvtState","extracted"]]]'])
    const report = afterActionReport(seal, doc)
    expect(report.prisonersBrought).toBeUndefined()
    expect(prisonersTaken(report)).toBe(1)
    expect(prisonersTaken(mergeReports([report, report]))).toBe(1)
    expect(debriefPrefill(questionsFor('seal'), seal, doc, report).prisoners).toEqual({ counts: { brought: 1 } })
  })

  it('are not results the import lacks', () => {
    const check = checkExport(exportOf(RESULTS), { campaignId: 'C', map: MAP, cycle: 3, instructionIds: mission.instructions.map((i) => i.id) })
    expect(check.unexpected).toEqual([])
  })

  it('the game master reads them whole', () => {
    const rows = resultRows(mission, exportOf(RESULTS))
    const air = rows.find((r) => r.id === 'air')!
    expect(air.known).toBe(false)
    expect(air.fields.find(([k]) => k === 'destroyed')![1]).toContain('destroy_3_1')
  })
})

// The export of RW_2's own Arma test of 0.9.19 (probe_airprisoners_ded1, 5 December 2026), rebuilt from the server
// log: real shapes, with `by` a list in the men rows and one name in the destroyed rows. RW_2 noted the pilot's bomb
// kills of a foot patrol were missing from it, so its counts are not complete; the shapes are what is tested.
describe('RW_2’s own export of 0.9.19', () => {
  const doc = readExport(readFileSync(join(__dirname, 'fixtures', 'rw2-0.9.19-air-prisoners-export.txt'), 'utf8')).doc!
  it('reads its air and prisoners results', () => {
    expect(airKillsFrom(doc)).toEqual({
      men: [
        { from: 'L06_DS_Cache', count: 1, by: ['Alpha 1-2'] },
        { from: 'RWP_retroCaller', count: 1, by: ['Alpha 1-1'] },
        { from: 'RWP_retroNoShooter', count: 1, by: ['Alpha 1-1'] }
      ],
      destroyed: [{ from: 'RWP_retroTruck', classname: 'O_Truck_02_covered_F', grid: '04230411', by: 'Alpha 1-1' }]
    })
    expect(prisonersFrom(doc)).toEqual([{ grid: '03060713', by: 'Alpha 1-1' }])
  })

  it('tells the team what it did in plain words, a vehicle the wreck table does not know as a target', () => {
    const report = afterActionReport(emptyMission(1, MAP), doc)
    expect(report.air).toEqual(['Air support (Alpha 1-2, Alpha 1-1) killed 3 enemy soldiers.', 'Air support (Alpha 1-1) destroyed 1 target.'])
    expect(report.prisoners).toEqual(['An enemy soldier taken at 03060713 was brought into base by Alpha 1-1.'])
    expect(prisonersTaken(report)).toBe(1)
  })
})
