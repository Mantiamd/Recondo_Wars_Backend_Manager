import { describe, expect, it } from 'vitest'
import { readExport } from '../src/shared/rw2/exportDocument'
import { buildImport, checkMission, emptyMission, nextDay, ronSaveCount, ronSavesFrom, RON_SECTION, type Mission } from '../src/shared/mission'
import { systemFor } from '../src/shared/rw2/registry'
import { FIXED_RESULT_IDS } from '../src/shared/rw2/contract'
import { writeImport } from '../src/shared/rw2/importDocument'
import { sitesStanding } from '../src/shared/staticDefense'
import { parseSqf } from '../src/shared/sqf/codec'

// The RON System (RW_2 0.9.14): where each player stood when their group leader set a RON is carried from the
// day's export into the next day's import, untouched, for the leader's "Move Team to RON?".

const MILLER = '[["uid","76561190000000001"],["name","Miller"],["side","west"],["group","Alpha 1-1"],["pos",[1000,2000,4.5]],["dir",90],["loadout",[["vn_m16","","","",[],[],""],[],[],["vn_b_uniform",[]],[],[],"","",[],["","","","","",""]]]]'
const ORTIZ = '[["uid","76561190000000002"],["name","Ortiz"],["side","west"],["group","Alpha 1-1"],["pos",[1003,2001,4.4]],["dir",95],["loadout",[]]]'

const exportWith = (rows: string) =>
  readExport(`[["header",[["type","export"],["campaignId","RW_TEST"],["map","rtbf_oscar_eight"],["cycle",3],["formatVersion",1]]],["results",[["ron",[["type","ron"],["players",${rows}]]]]]]`).doc!

const DAY_ONE: Mission = { ...emptyMission(3, 'rtbf_oscar_eight'), status: 'results' }

describe('RON saves', () => {
  it('are a section and a fixed result of the RW_2 this app was built against', () => {
    expect(systemFor('section', RON_SECTION)).toBeDefined()
    expect(systemFor('section', 'playerPersistence')).toBeUndefined()
    expect(FIXED_RESULT_IDS).toContain('ron')
  })

  it('carry what the export saved into the next day, untouched', () => {
    const next = nextDay(DAY_ONE, exportWith(`[${MILLER},${ORTIZ}]`))
    expect(ronSaveCount(next)).toBe(2)
    expect(next.ronSaves).toBe(ronSavesFrom(exportWith(`[${MILLER},${ORTIZ}]`)))
  })

  it('are not carried forward by the app: a day that saved none ends them', () => {
    const carried = { ...DAY_ONE, ronSaves: `[${MILLER}]` }
    expect(nextDay(carried, exportWith('[]')).ronSaves).toBeUndefined()
    expect(nextDay(carried, undefined).ronSaves).toBeUndefined()
  })

  it('go back to the game in the ron section, and nothing is written without them', () => {
    const next = nextDay(DAY_ONE, exportWith(`[${MILLER}]`))
    const doc = buildImport('RW_TEST', { ...next, debug: true })
    const section = doc.settings.get(RON_SECTION)!
    expect(section.get('debug')).toBe(true)
    expect(section.get('players')).toEqual(readExport(`[["header",[["type","export"],["campaignId","X"],["map","m"],["cycle",1],["formatVersion",1]]],["results",[["r",[["v",[${MILLER}]]]]]]]`).doc!.results.get('r')!.get('v'))
    expect(writeImport(doc)).toContain('"ron"')
    expect(buildImport('RW_TEST', { ...DAY_ONE, status: 'draft' }).settings.has(RON_SECTION)).toBe(false)
    expect(checkMission({ ...next, status: 'draft' }, { campaign: { id: 'RW_TEST', maps: ['rtbf_oscar_eight'] } as never, assets: [], worldSizes: {} } as never).filter((i) => i.message.includes('RON'))).toEqual([])
  })
})

// Broken Axle, 31 December 2026: after a RON the next day brought back the four guns the pilots had destroyed.
describe('the guns of a Static Defense on the next day', () => {
  const SITES = '[["09400460",0,"vn_o_nva_static_zpu4"],["09360452",0,"vn_o_nva_static_zpu4"],["10221004",0,"vn_o_nva_static_zpu4"]]'
  const gun = (grid: string, state: string) => `[["grid","${grid}"],["class","vn_o_nva_static_zpu4"],["state","${state}"]]`
  const exportOf = (guns: string[]) =>
    readExport(`[["header",[["type","export"],["campaignId","RW_TEST"],["map","rtbf_oscar_eight"],["cycle",3],["formatVersion",1]]],["results",[["staticDefense_3_1",[["type","staticDefense"],["spawned",true],["kia",3],["guns",[${guns.join(',')}]]]]]]]`).doc!
  const day: Mission = {
    ...DAY_ONE,
    instructions: [{ type: 'staticDefense', id: 'staticDefense_3_1', label: 'Guns', entity: null, faction: 'nva', tier: '', grid: '', overrides: { spawnMode: 'timer' }, extra: { sites: SITES } }]
  }
  const gridsAfter = (guns: string[]) => nextDay(day, exportOf(guns)).instructions.map((i) => (parseSqf(i.extra.sites!) as string[][]).map((r) => r[0]))

  it('are sent again without the ones destroyed', () => {
    expect(gridsAfter([gun('09400460', 'destroyed'), gun('09360452', 'manned'), gun('10221004', 'destroyed')])).toEqual([['09360452']])
    // The day before keeps its own.
    expect(day.instructions[0]!.extra.sites).toBe(SITES)
  })

  it('keep a gun whose crew alone is dead, and one that never spawned', () => {
    expect(gridsAfter([gun('09400460', 'silenced'), gun('09360452', 'pending'), gun('10221004', 'skipped')])).toEqual([['09400460', '09360452', '10221004']])
  })

  it('leave the Static Defense out once every gun is gone, and keep it whole without a result', () => {
    expect(gridsAfter([gun('09400460', 'destroyed'), gun('09360452', 'destroyed'), gun('10221004', 'destroyed')])).toEqual([])
    expect(nextDay(day, undefined).instructions[0]!.extra.sites).toBe(SITES)
  })

  it('lose one gun for each one lost, and a list that cannot be read is left as it is', () => {
    const two = '[["09400460",0],["09400460",90]]'
    const lost = [[['grid', '09400460'], ['state', 'destroyed']]]
    expect(parseSqf(sitesStanding(two, lost)!)).toEqual([['09400460', 90]])
    expect(sitesStanding('not a list', lost)).toBe('not a list')
    expect(sitesStanding(two, undefined)).toBe(two)
  })
})
