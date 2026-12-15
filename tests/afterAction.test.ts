import { describe, expect, it } from 'vitest'
import { afterActionReport, isEmptyReport } from '../src/shared/afterAction'
import type { Mission } from '../src/shared/mission'
import { readExport } from '../src/shared/rw2/exportDocument'

// Results as the game exported them for a real mission: a photograph and a destroy objective among patrols,
// trackers and a reinforcement zone the team never met.
const EXPORT =
  '[["header",[["type","export"],["campaignId","RW_TEST"],["map","rtbf_oscar_eight"],["cycle",1],["formatVersion",1]]],["results",[' +
  '["areaPatrol_1_1",[["type","areaPatrol"],["spawned",true],["detected",false],["kia",2],["enemyKilled",0],["contacts",[]],["groupSize",3]]],' +
  '["photograph_1_1",[["type","photograph"],["status","spawned"],["progress",[1,2]],["grid","12510461"],["completedBy",""],["completedAt",[]],["detected",false],["kia",0],["enemyKilled",0],["contacts",[]],["targetClass","Land_Bulldozer_01_abandoned_F"],["photoTaken",true],["photoTakenBy","Alpha 1-1"],["photoTakenAt",[["clock","09:03"],["seconds",233]]]]],' +
  '["tracker_1_1",[["type","tracker"],["spawnCount",1],["groupSize",2],["dogs",0],["dogsKilled",0],["gaveUp",0],["despawned",0],["detected",false],["kia",1],["enemyKilled",0],["contacts",[]]]],' +
  '["reinforcements_1_1",[["type","reinforcements"],["triggered",false],["commsCut",""],["wave",0],["groupsSpawned",0],["kia",0],["enemyKilled",0],["contacts",[]]]],' +
  '["destroy_1_1",[["type","destroy"],["status","completed"],["progress",[1,1]],["grid","11310501"],["completedBy","Alpha 1-1"],["completedAt",[["clock","09:41"],["seconds",2511]]],["detected",true],["kia",0],["enemyKilled",0],["contacts",[]],["targetClass","Box_East_Ammo_F"],["deliveries",0],["trapsPlaced",4],["trapsDetonated",0],["trapsDisarmed",0]]],' +
  '["turnin_1",[["type","intelTurnIn"],["itemsTotal",3],["turnIns",[[["player","GoonSix"],["uid","7656"],["group","Alpha 1-1"],["items",[["rw_document",2]]],["photographs",["photograph_1_1"]],["soilSamples",[]],["blackboxes",[]],["at",[["clock","10:15"],["seconds",4100]]]]]]]],' +
  '["village_1",[["type","civilianActivity"],["kia",0],["civiliansKilled",1],["intelGiven",[[["topic","opfor"],["about","footPatrol_1_1"],["player","GoonSix"],["uid","7656"],["group","Alpha 1-1"],["clock","08:50"],["seconds",120]]]]]]' +
  ']]]'

const ins = (id: string, type: string, label: string, grid: string) => ({ id, type, label, grid, entity: null, faction: 'nva', tier: 'nva65', overrides: {} })
const MISSION = {
  cycle: 1,
  status: 'results',
  title: '',
  map: 'rtbf_oscar_eight',
  guidance: '',
  notes: '',
  sections: {},
  instructions: [
    ins('areaPatrol_1_1', 'areaPatrol', 'Way station security', '12600470'),
    ins('photograph_1_1', 'photograph', 'River landing way station', '12510461'),
    ins('tracker_1_1', 'tracker', 'Trackers on the base trail', '11500490'),
    ins('reinforcements_1_1', 'reinforcements', 'Reaction force', '12000480'),
    ins('destroy_1_1', 'destroy', 'Crossing cache', '11310501')
  ]
} as unknown as Mission

const report = () => afterActionReport(MISSION, readExport(EXPORT).doc!)

describe('the after action report', () => {
  it('confirms each task the team was given: done, partly done, and what the game recorded of it', () => {
    expect(report().tasks).toEqual([
      {
        task: 'Find and photograph the target',
        name: 'River landing way station',
        grid: '12510461',
        outcome: 'partly',
        outcomeText: 'Partly done (1 of 2)',
        details: ['Photograph taken by Alpha 1-1 at 09:03. The film counts once it is turned in at an Intel Turn-In.']
      },
      { task: 'Find and destroy the target', name: 'Crossing cache', grid: '11310501', outcome: 'done', outcomeText: 'Done', details: ['Completed by Alpha 1-1 at 09:41.'] }
    ])
  })

  it('lists what was brought back and turned in, and what residents told the team', () => {
    const r = report()
    expect(r.broughtBack).toEqual(['GoonSix (Alpha 1-1) turned in photos of 1 objective, 2 captured documents or items at 10:15.'])
    expect(r.told).toEqual(['A resident told GoonSix about enemy activity at 08:50.'])
  })

  it('counts the enemy and civilians killed', () => {
    expect(report()).toMatchObject({ enemyKilled: 3, civiliansKilled: 1 })
  })

  it('gives away nothing the team would not know', () => {
    const text = JSON.stringify(report())
    // What else was out there, by name or kind.
    for (const hidden of ['Way station security', 'Trackers', 'Reaction force', 'areaPatrol', 'tracker', 'reinforcements', 'footPatrol_1_1']) expect(text).not.toContain(hidden)
    // What the enemy noticed, what it held, and how the site was defended.
    for (const hidden of ['detected', 'spawn', 'triggered', 'traps', 'targetClass', 'Box_East_Ammo_F', 'groupSize', 'contacts']) expect(text).not.toContain(hidden)
  })

  it('reports people recovered, captured or lost', () => {
    const doc = readExport(
      '[["header",[["type","export"],["campaignId","RW_TEST"],["map","rtbf_oscar_eight"],["cycle",1],["formatVersion",1]]],["results",[' +
        '["hvt_1",[["type","hvt"],["status","captured"],["progress",[1,1]],["grid","12000500"],["completedBy","Alpha 1-1"],["completedAt",[["clock","11:00"],["seconds",1]]],["kia",4],["hvtState","extracted"]]],' +
        '["pow_1",[["type","pow"],["status","failed"],["progress",[0,2]],["grid","12100500"],["completedBy",""],["completedAt",[]],["kia",0],["prisoners",[[["name","SSG Hale"],["class","x"],["state","dead"],["extractedBy",""],["killedBy","enemy"]],[["name","SGT Ruiz"],["class","x"],["state","extracted"],["extractedBy","Alpha 1-1"],["killedBy",""]]]]]]' +
        ']]]'
    ).doc!
    const mission = { ...MISSION, instructions: [ins('hvt_1', 'hvt', 'Province chief', '12000500'), ins('pow_1', 'pow', 'Camp on the ridge', '12100500')] } as unknown as Mission
    const r = afterActionReport(mission, doc)
    expect(r.tasks.map((t) => [t.outcomeText, t.details])).toEqual([
      ['Done', ['Completed by Alpha 1-1 at 11:00.', 'The individual was brought back alive.']],
      ['Failed', ['SSG Hale: killed.', 'SGT Ruiz: brought back alive by Alpha 1-1.']]
    ])
  })

  it('is empty when nothing was done', () => {
    const doc = readExport('[["header",[["type","export"],["campaignId","RW_TEST"],["map","rtbf_oscar_eight"],["cycle",1],["formatVersion",1]]],["results",[["areaPatrol_1_1",[["type","areaPatrol"],["kia",0]]]]]]').doc!
    expect(isEmptyReport(afterActionReport(MISSION, doc))).toBe(true)
  })
})
