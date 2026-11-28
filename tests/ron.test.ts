import { describe, expect, it } from 'vitest'
import { readExport } from '../src/shared/rw2/exportDocument'
import { buildImport, checkMission, emptyMission, nextDay, ronSaveCount, ronSavesFrom, RON_SECTION, type Mission } from '../src/shared/mission'
import { systemFor } from '../src/shared/rw2/registry'
import { FIXED_RESULT_IDS } from '../src/shared/rw2/contract'
import { writeImport } from '../src/shared/rw2/importDocument'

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
