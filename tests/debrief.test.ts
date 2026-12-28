import { beforeEach, describe, expect, it } from 'vitest'
import { afterActionReport } from '../src/shared/afterAction'
import { compositionById } from '../src/shared/compositions'
import { answeredQuestions, cleanAnswers, debriefBeliefs, debriefPrefill, debriefWrecks, DESTROYED_THINGS, questionsFor, type DebriefAnswers } from '../src/shared/debrief'
import { emptyMission, type Mission, type MissionInstruction } from '../src/shared/mission'
import { readExport } from '../src/shared/rw2/exportDocument'
import { applyChange, cleanValues, defaultTheater, emptyWorldData, type WorldData } from '../src/shared/world'

const MAP = 'rtbf_tien_giang'
const campaign = { name: 'Test', maps: [MAP], cycle: 4 }
const now = new Date('2026-11-22T12:00:00Z')
const DAY = '1968-03-05T06:00'
const ins = (type: string, id: string, grid: string, more: Partial<MissionInstruction> = {}): MissionInstruction => ({ type, id, label: '', entity: null, faction: 'nva', tier: '', grid, overrides: {}, extra: {}, ...more })
const missionOf = (...instructions: MissionInstruction[]): Mission => ({ ...emptyMission(4, MAP), instructions, time: DAY })
const exportOf = (results: string) => readExport(`[["header",[["type","export"],["campaignId","C"],["map","${MAP}"],["cycle",4],["formatVersion",1]]],["results",[${results}]]]`).doc!

describe('the debrief’s questions', () => {
  it('every team is asked the common ones, and each profile adds its own in the right section', () => {
    const sog = questionsFor('sog')
    const seal = questionsFor('seal')
    expect(questionsFor().map((q) => q.id)).toEqual(['insertion', 'insertionPoints', 'feintPoints', 'route', 'enemySeen', 'trails', 'installations', 'destroyed', 'broughtBack', 'prisoners', 'enemyCasualties', 'losses', 'detection', 'contact', 'civilians', 'extraction', 'extractionPoints', 'support', 'supportSeen', 'supportReport', 'weather', 'assessment', 'recommendations'])
    expect(sog.map((q) => q.id)).toEqual(expect.arrayContaining(['lzReport', 'trailWatchers', 'roadWatch', 'wire', 'pursuit', 'enemyUnits', 'air', 'airStrikes']))
    expect(seal.map((q) => q.id)).toEqual(expect.arrayContaining(['insertionCraft', 'waterTraffic', 'boats', 'structures', 'detainees', 'boobyTraps', 'village', 'summaryCard']))
    expect(sog.length).toBe(23 + 8)
    expect(seal.length).toBe(23 + 8)
    // The landing zone report follows the insertion questions, before the route.
    expect(sog.map((q) => q.id).slice(0, 4)).toEqual(['insertion', 'insertionPoints', 'feintPoints', 'lzReport'])
  })

  it('is well formed: ids unique, choices and counts where the kind needs them', () => {
    for (const profile of ['sog', 'seal'] as const) {
      const questions = questionsFor(profile)
      expect(new Set(questions.map((q) => q.id)).size).toBe(questions.length)
      for (const q of questions) {
        expect(['text', 'choice', 'counts', 'sightings', 'places', 'destroyed', 'points'], q.id).toContain(q.kind)
        if (q.kind === 'choice') expect(q.choices?.length, q.id).toBeGreaterThan(1)
        if (q.kind === 'counts') expect(q.counts?.length, q.id).toBeGreaterThan(0)
        if (q.prefill) expect(['broughtBack', 'prisoners', 'enemyKilled', 'destroyedTasks']).toContain(q.prefill)
      }
    }
    // Detection, contact and pursuit tell the game master what the enemy now knows; they are not for the journal.
    expect(questionsFor('sog').filter((q) => q.gameMasterOnly).map((q) => q.id)).toEqual(['detection', 'contact', 'pursuit'])
  })
})

describe('the answers', () => {
  const questions = questionsFor('sog')

  it('are cleaned to the questions asked', () => {
    const clean = cleanAnswers(
      {
        insertion: { choice: 'hot', text: '  Inserted at 0452 1873.  ' },
        detection: { choice: 'maybe' },
        enemyCasualties: { counts: { confirmed: 3.7, probable: -1, other: 9 } },
        destroyed: { rows: [{ what: 'fuelTruck', count: 2, grid: '0460 0880', how: 'airStrike' }, { what: 'spaceship', grid: '04600880' }, { what: 'hut', grid: '04610881', how: 'magic' }] },
        enemySeen: { rows: [{ size: 'Squad', activity: 'moving south', grid: '0470 0890' }, {}] },
        nonsense: { text: 'dropped' },
        route: { text: '   ' }
      },
      questions
    )
    expect(clean).toEqual({
      insertion: { choice: 'hot', text: 'Inserted at 0452 1873.' },
      enemyCasualties: { counts: { confirmed: 3 } },
      destroyed: { rows: [{ what: 'fuelTruck', count: 2, grid: '04600880', how: 'airStrike' }, { what: 'hut', count: 1, grid: '04610881' }] },
      enemySeen: { rows: [{ size: 'Squad', activity: 'moving south', grid: '04700890' }] }
    })
    expect(cleanAnswers('nothing', questions)).toEqual({})
  })

  it('are kept and given to the AI as question and answer in plain words', () => {
    const answered = answeredQuestions(questions, {
      insertion: { choice: 'hot', text: 'Two ships, LZ at 0452 1873.' },
      destroyed: { rows: [{ what: 'fuelTruck', count: 2, grid: '04600880', how: 'airStrike' }] },
      detection: { choice: 'detected', text: 'Signal shots at dusk.' }
    })
    expect(answered).toEqual([
      { id: 'insertion', section: 'Insertion', question: questions[0]!.question, answer: 'Hot. Two ships, LZ at 0452 1873.' },
      { id: 'destroyed', section: 'Results', question: 'What did you destroy?', answer: '2 fuel trucks at 0460 0880 by air strike.' },
      { id: 'detection', section: 'Contact', question: expect.any(String), answer: 'Detected. Signal shots at dusk.', gameMasterOnly: true }
    ])
  })

  it('offers every thing in the wreck table to say was destroyed', () => {
    expect(DESTROYED_THINGS.map((t) => t.id)).toEqual(expect.arrayContaining(['fuelTruck', 'hut', 'boat', 'unknown']))
  })
})

describe('what the form starts from', () => {
  const questions = questionsFor('sog')
  const mission = missionOf(
    ins('destroy', 'destroy_4_1', '04600880', { label: 'Fuel dump', overrides: { targetClass: 'vn_o_wheeled_z157_fuel' } }),
    ins('convoy', 'convoy_4_1', '05000900', { label: 'Night convoy' }),
    ins('camp', 'camp_4_1', '06000900', { label: 'Hidden camp' })
  )
  const doc = exportOf(
    [
      `["destroy_4_1",[["type","destroy"],["status","destroyed"],["grid","04600880"],["kia",2]]]`,
      `["convoy_4_1",[["type","convoy"],["vehiclesLost",2],["kia",3],["contacts",[[["kind","loss"],["grid","05100910"]]]]]]`,
      `["camp_4_1",[["type","camp"],["grid","06000900"],["kia",1],["detected",true]]]`,
      `["intel_1",[["type","intelTurnIn"],["turnIns",[[["player","Miller"],["group","Alpha"],["items",[["vn_o_item_map",2]]],["photographs",[]]]]]]]`
    ].join(',')
  )

  it('holds the team’s own destroyed target, what it turned in and the enemy it killed, and nothing else of the results', () => {
    const prefill = debriefPrefill(questions, mission, doc, afterActionReport(mission, doc))
    expect(prefill).toEqual({
      destroyed: { rows: [{ what: 'fuelTruck', count: 1, grid: '0460 0880', how: 'demolition', note: 'Fuel dump' }] },
      broughtBack: { text: 'Miller (Alpha) turned in 2 captured documents or items.' },
      enemyCasualties: { counts: { confirmed: 6 } }
    })
    // The convoy and the camp the team was never sent to are not in it.
    const shown = JSON.stringify(prefill)
    for (const secret of ['convoy', 'Night convoy', '05100910', '05000900', 'camp', 'Hidden camp', '06000900']) expect(shown).not.toContain(secret)
  })

  it('is empty before results are in', () => {
    expect(debriefPrefill(questions, mission, undefined, undefined)).toEqual({})
  })
})

describe('into the world', () => {
  const questions = questionsFor('sog')
  let data: WorldData
  beforeEach(() => {
    data = defaultTheater(emptyWorldData(), campaign, now)!.data
    data = applyChange(data, campaign, { op: 'create', table: 'entity', values: { name: 'Truck park', kind: 'installation', side: 'opfor', theater: 1, status: 'active' } }, { actor: 'human' }, now).data
  })
  const keep = (values: Record<string, unknown>) => {
    data = applyChange(data, campaign, { op: 'create', table: 'entity', values }, { actor: 'app' }, now).data
    return data.state.entity.at(-1)!
  }
  const ctx = () => ({ state: data.state, time: DAY, cycle: 4 })

  it('what the team saw and destroyed becomes its spot reports', () => {
    const answers: DebriefAnswers = {
      enemySeen: { rows: [{ size: 'Platoon', activity: 'digging in', grid: '04700890', time: '1400' }] },
      installations: { rows: [{ what: 'Six bunkers, empty', grid: '04800890' }] },
      lzReport: { rows: [{ what: 'LZ Pear, one ship', grid: '04520873' }] },
      destroyed: { rows: [{ what: 'cargoTruck', count: 2, grid: '05000900', how: 'smallArms' }] },
      route: { text: 'Along the ridge.' }
    }
    const beliefs = debriefBeliefs(questions, answers, missionOf(), { cycle: 4 })
    expect(beliefs.map((b) => b.belief)).toEqual([
      'Landing zone: LZ Pear, one ship at 0452 0873',
      'Enemy seen: Platoon, digging in at 0470 0890 (1400)',
      'Installations found: Six bunkers, empty at 0480 0890',
      'The team destroyed: 2 trucks at 0500 0900 by small arms'
    ])
    for (const b of beliefs) {
      expect(b).toMatchObject({ side: 'blufor', status: 'reported', source: 'Team debrief, cycle 4', map: MAP })
      expect(cleanValues('knowledge', b, data.state, [MAP])).toHaveProperty('values')
    }
  })

  it('a thing destroyed where a wreck site is already kept from the results says how, and adds what the results did not count', () => {
    const mission = missionOf(ins('destroy', 'destroy_4_1', '04600880', { composition: 'nva/vehicles/refuel_point' }), ins('convoy', 'convoy_4_1', '05000900'))
    const site = keep({ name: 'Wreckage of the refuel point', kind: 'wreck', side: 'opfor', theater: 1, map: MAP, grid: '04600880', status: 'destroyed', instructionId: 'destroy_4_1', destroyedAt: DAY, how: 'demolition', layout: 'site', composition: 'nva/vehicles/refuel_point' })
    const road = keep({ name: 'Wrecks beside the route', kind: 'wreck', side: 'opfor', theater: 1, map: MAP, grid: '05100910', status: 'destroyed', instructionId: 'convoy_4_1', destroyedAt: DAY, how: 'unknown', layout: 'roadside', remains: ['cargoTruck'] })
    const done = debriefWrecks({ destroyed: { rows: [{ what: 'fuelTruck', count: 1, grid: '04600880', how: 'airStrike' }, { what: 'cargoTruck', count: 3, grid: '05100915', how: 'airStrike' }] } }, questions, mission, ctx())
    expect(done.create).toEqual([])
    expect(done.update).toEqual([
      { id: site.id, values: { how: 'airStrike' } },
      { id: road.id, values: { how: 'airStrike', remains: ['cargoTruck', 'cargoTruck', 'cargoTruck'] } }
    ])
  })

  it('trucks shot up at a site that still stands mark those trucks destroyed, each once', () => {
    const park = compositionById('nva/vehicles/logistics_trucks')!
    const mission = missionOf(ins('destroy', 'destroy_4_1', '11200900', { label: 'Truck park', entity: 1, composition: park.id }))
    const answers: DebriefAnswers = { destroyed: { rows: [{ what: 'cargoTruck', count: 1, grid: '11200900', how: 'smallArms' }, { what: 'cargoTruck', count: 1, grid: '11210901' }] } }
    const { create } = debriefWrecks(answers, questions, mission, ctx())
    expect(create.map((c) => [c.destroyedObjects, c.composition, c.from, c.layout, c.grid])).toEqual([
      [['4'], park.id, 1, 'site', '11200900'],
      [['7'], park.id, 1, 'site', '11200900']
    ])
    expect(create[0]).toMatchObject({ kind: 'wreck', side: 'opfor', how: 'smallArms', instructionId: 'destroy_4_1', destroyedAt: DAY })
    for (const c of create) expect(cleanValues('entity', c, data.state, [MAP])).toHaveProperty('values')
    // Next time, the two already marked are not marked again.
    for (const c of create) keep(c)
    expect(debriefWrecks({ destroyed: { rows: [{ what: 'cargoTruck', count: 5, grid: '11200900' }] } }, questions, mission, ctx()).create.map((c) => ((c.destroyedObjects as string[]).length > 0 ? c.destroyedObjects : c.remains))).toEqual([['8'], ['cargoTruck', 'cargoTruck', 'cargoTruck', 'cargoTruck']])
  })

  it('anything else destroyed is a wreck site of its own where the team says', () => {
    const { create } = debriefWrecks({ destroyed: { rows: [{ what: 'boat', count: 2, grid: '07000900', how: 'smallArms', note: 'Sampans at the bend' }, { what: 'hut' }] } }, questions, missionOf(), ctx())
    expect(create).toHaveLength(1)
    expect(create[0]).toMatchObject({ name: 'Wreckage: 2 boats or sampans destroyed by the team', grid: '07000900', layout: 'site', remains: ['boat', 'boat'], how: 'smallArms', instructionId: '' })
    expect(cleanValues('entity', create[0]!, data.state, [MAP])).toHaveProperty('values')
  })
})
