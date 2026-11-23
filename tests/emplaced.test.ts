import { describe, expect, it } from 'vitest'
import { readExport } from '../src/shared/rw2/exportDocument'
import { buildImport, emplacedCount, emplacedFrom, emptyMission, nextDay, EMPLACED_SECTION, type Mission } from '../src/shared/mission'
import { systemFor } from '../src/shared/rw2/registry'

// Emplaced Munitions (docs/EMPLACED_MUNITIONS.md): the mines and claymores a team leaves out overnight are carried
// from the day's export into the next day's import, untouched.

const CLAYMORE = '[["ammo","ACE_ClaymoreDirectionalMine_Remote_Ammo"],["magazine","ClaymoreDirectionalMine_Remote_Mag"],["trigger","Command"],["pos",[1000,2000,0.1]],["vectorDirUp",[[0,1,0],[0,0,1]]],["owner","76561190000000001"],["detonator","ACE_Clacker"]]'
const TRIPWIRE = '[["ammo","APERSTripMine_Wire_Ammo"],["magazine","APERSTripMine_Wire_Mag"],["trigger","Tripwire"],["pos",[1010,2005,0]],["vectorDirUp",[[1,0,0],[0,0,1]]],["owner",""],["detonator",""]]'

const exportWith = (rows: string) =>
  readExport(`[["header",[["type","export"],["campaignId","RW_TEST"],["map","rtbf_oscar_eight"],["cycle",3],["formatVersion",1]]],["results",[["emplaced",[["type","emplacedMunitions"],["munitions",${rows}]]]]]]`).doc!

const DAY_ONE: Mission = { ...emptyMission(3, 'rtbf_oscar_eight'), status: 'results' }

describe('emplaced munitions', () => {
  it('carries what the export left in place into the next day', () => {
    const next = nextDay(DAY_ONE, exportWith(`[${CLAYMORE},${TRIPWIRE}]`))
    expect(emplacedCount(next)).toBe(2)
    expect(next.emplaced).toBe(emplacedFrom(exportWith(`[${CLAYMORE},${TRIPWIRE}]`)))
  })

  it('drops the record when the day reported none, or reported nothing', () => {
    const carried = { ...DAY_ONE, emplaced: `[${CLAYMORE}]` }
    expect(nextDay(carried, exportWith('[]')).emplaced).toBeUndefined()
    expect(nextDay(carried, undefined).emplaced).toBeUndefined()
  })

  it('writes the section only when RW_2 has the system', () => {
    const mission = { ...emptyMission(4, 'rtbf_oscar_eight'), emplaced: `[${CLAYMORE}]` }
    const settings = buildImport('RW_TEST', mission).settings
    if (systemFor('section', EMPLACED_SECTION)) expect(settings.get(EMPLACED_SECTION)?.get('munitions')).toHaveLength(1)
    else expect(settings.has(EMPLACED_SECTION)).toBe(false)
  })
})
