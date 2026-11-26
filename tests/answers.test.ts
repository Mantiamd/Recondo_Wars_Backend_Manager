import { describe, expect, it } from 'vitest'
import { DRAFTABLE, draftMissionRequest, draftToMission, type DraftedInstruction, type DraftReply } from '../src/shared/aiDraft'
import { ANSWERS, answersOf, fieldProblems, stagesProblem } from '../src/shared/answers'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import catalog from '../src/shared/missionCatalog.json'
import { checkMission, emptyMission } from '../src/shared/mission'
import { parseSqf } from '../src/shared/sqf/codec'
import { pairsOf } from '../src/shared/staticDefense'
import { emptyWorld } from '../src/shared/world'

const assets = startingCampaignAssets('nva_vc')
const state = emptyWorld()
const current = { ...emptyMission(2, 'rtbf_tien_giang'), guidance: '' }
const reply = (instructions: Partial<DraftedInstruction>[]): DraftReply => ({
  title: 'T',
  concept: 'C',
  instructions: instructions.map((i) => ({ system: 'footPatrol', name: 'X', grid: '01000100', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r', ...i }))
})
const draft = (instructions: Partial<DraftedInstruction>[], profile: 'seal' | 'sog' = 'seal', fields?: () => { pos: [number, number]; size: [number, number]; dir: number }[]) =>
  draftToMission(reply(instructions), current, assets, state, profile, undefined, { random: () => 0, fields })
const errors = (mission: ReturnType<typeof draft>['mission']) => checkMission(mission, { campaign: { id: 'c', maps: ['rtbf_tien_giang'] }, assets, profileId: 'seal' }).filter((i) => i.level === 'error')

describe('what the planner may answer', () => {
  it('names only answers the app knows, and every system the author wants the AI to use is draftable', () => {
    for (const entry of catalog.systems) for (const a of entry.answers ?? []) expect(ANSWERS, `${entry.id}: ${a}`).toContain(a)
    const ids = DRAFTABLE.map((s) => s.id)
    for (const id of ['poo', 'boatRoute', 'waterwayAmbience', 'logisticsRoute', 'pow', 'kitCarson', 'convoy', 'civilianTraffic', 'civilianActivity', 'staticDefense']) expect(ids, id).toContain(id)
    expect(answersOf('logisticsRoute')).toEqual(['stages'])
  })

  it('the request asks for each answer, null where a system does not take it', () => {
    const request = draftMissionRequest({ campaign: { name: 'C', cycle: 1, gameTime: '', blufor: '', enemy: '' }, mission: current, assets, state, profileId: 'seal' })
    const item = (request.schema as { properties: { instructions: { items: { required: string[] } } } }).properties.instructions.items
    expect(item.required).toEqual(expect.arrayContaining(['startGrid', 'endGrid', 'waypoints', 'haltAt', 'loop', 'stages', 'prisoners', 'informant']))
    expect(request.user).toContain('"answers"')
  })
})

describe('routes', () => {
  it('Convoy: start, end and the grids it must pass', () => {
    const { mission, dropped } = draft([{ system: 'convoy', faction: 'nva', startGrid: 'edge', endGrid: '0637 0637', waypoints: ['07000700', 'bad'] }])
    expect(dropped).toEqual([])
    expect(mission.instructions[0]).toMatchObject({ overrides: { startGrid: 'edge', endGrid: '06370637' }, extra: { poiGrid: '["07000700"]' } })
    expect(errors(mission)).toEqual([])
  })

  it('Civilian Traffic: a start or end makes it a route; loop drives back', () => {
    const route = draft([{ system: 'civilianTraffic', faction: null, endGrid: 'edge', loop: true }]).mission.instructions[0]!
    expect(route.overrides).toMatchObject({ mode: 'route', endGrid: 'edge', routeMode: 'return' })
    const zone = draft([{ system: 'civilianTraffic', faction: null }]).mission.instructions[0]!
    expect(zone.overrides.mode).toBeUndefined()
  })

  it('Boat Route: waypoints on the water and the pauses among them', () => {
    const { mission } = draft([{ system: 'boatRoute', waypoints: ['00600279', '00730290', '00880304'], haltAt: [2, 9, 2], endGrid: 'edge' }])
    expect(mission.instructions[0]!.extra).toMatchObject({ waypointGrids: '["00600279", "00730290", "00880304"]', haltWaypoints: '[2]' })
    expect(errors(mission)).toEqual([])
  })

  it('Waterway Ambience: no waypoints, no instruction; loop sets the route mode', () => {
    expect(draft([{ system: 'waterwayAmbience', faction: null, waypoints: [] }]).dropped).toEqual(['X: civilian boats need waypoints on the water to follow.'])
    const { mission } = draft([{ system: 'waterwayAmbience', faction: null, waypoints: ['00600279', '00730290'], loop: true }])
    expect(mission.instructions[0]!.overrides.routeMode).toBe('loop')
    expect(errors(mission)).toEqual([])
  })
})

describe('Logistics Route', () => {
  const leg = (type: string, from: string | null, to: string | null, waypoints: string[] | null = null) => ({ type, from, to, grid: null, waypoints, composition: null, waitSeconds: null })
  const stop = (type: string, grid: string) => ({ type, from: null, to: null, grid, waypoints: null, composition: null, waitSeconds: type === 'drop' ? 90 : null })

  it('a chain that runs is written as the mod reads it', () => {
    const { mission, dropped } = draft([{ system: 'logisticsRoute', faction: 'vc', stages: [leg('boat', 'edge', null, ['00600279']), stop('stash', '00880304'), leg('carry', null, '00950330'), leg('truck', null, null), stop('drop', '01200410'), leg('truck', null, 'edge')] }])
    expect(dropped).toEqual([])
    const stages = parseSqf(mission.instructions[0]!.extra.stages!) as unknown[]
    expect(stages[0]).toEqual([['type', 'boat'], ['from', 'edge'], ['waypointGrids', ['00600279']]])
    expect(stages[4]).toEqual([['type', 'drop'], ['grid', '01200410'], ['waitTime', 90]])
    expect(errors(mission)).toEqual([])
  })

  it('a leg that ends at a stash or drop sends no "to" (2026-11-26 Ham Luong: RW_2 warned that it ignores it)', () => {
    const { mission, dropped } = draft([{ system: 'logisticsRoute', faction: 'vc', stages: [leg('boat', 'edge', '00880304', ['00600279']), stop('stash', '00880304'), leg('carry', null, '00950330'), leg('truck', null, '01200410'), stop('drop', '01200410'), leg('truck', null, 'edge')] }])
    expect(dropped).toEqual([])
    const stages = parseSqf(mission.instructions[0]!.extra.stages!) as [string, unknown][][]
    expect(stages[0]!.some(([k]) => k === 'to')).toBe(false)
    expect(stages[3]!.some(([k]) => k === 'to')).toBe(false)
    // A hand-over between two legs keeps it, and so does the last leg's edge.
    expect(stages[2]).toContainEqual(['to', '00950330'])
    expect(stages[5]).toContainEqual(['to', 'edge'])
  })

  it('one that would not run is left out and said why, and the mission check finds it in one built by hand', () => {
    expect(draft([{ system: 'logisticsRoute', stages: [leg('carry', 'edge', 'edge')] }]).dropped[0]).toMatch(/must start with a boat or truck leg from the map edge/)
    expect(stagesProblem([{ type: 'truck', from: 'edge' }, { type: 'stash', grid: '1' }, { type: 'drop', grid: '2' }, { type: 'truck', to: 'edge' }])).toMatch(/two stops in a row/)
    expect(stagesProblem([{ type: 'truck', from: 'edge' }, { type: 'drop', grid: '1' }, { type: 'boat', to: 'edge' }])).toMatch(/boat leg at stage 3 must start/)
    expect(stagesProblem([{ type: 'truck', from: 'edge' }, { type: 'truck', to: 'edge' }])).toMatch(/at least one drop/)
    expect(fieldProblems({ type: 'logisticsRoute', extra: { stages: '[[["type", "truck"], ["from", "edge"]]]' } })[0]).toMatch(/will not run/)
  })
})

describe('POW and Kit Carson', () => {
  it('POW: prisoners from the list only, at least one', () => {
    const { mission, dropped } = draft([{ system: 'pow', faction: 'vc', prisoners: [{ classname: 'vn_b_men_aircrew_01', name: 'Lt Hale' }, { classname: 'B_Soldier_F', name: null }] }])
    expect(mission.instructions[0]!.extra.prisoners).toBe('[[["class", "vn_b_men_aircrew_01"], ["name", "Lt Hale"]]]')
    expect(dropped).toEqual(['X: 1 prisoner(s) not in the list of who may be held were left out.'])
    expect(draft([{ system: 'pow', faction: 'vc', prisoners: [] }]).dropped).toEqual(['X: a POW camp needs at least one prisoner from the list.'])
    expect(fieldProblems({ type: 'pow', extra: {} })).toEqual(['a POW camp needs at least one prisoner'])
  })

  it('Kit Carson: his lines, what they need first, and tips that point at the mission’s own objectives', () => {
    const { mission, dropped } = draft([
      { system: 'destroy', name: 'Cache by the orchard', grid: '05260891', faction: null },
      {
        system: 'kitCarson',
        name: 'Informant',
        faction: null,
        grid: '05760381',
        informant: {
          name: 'Nguyen Van Ba',
          lines: [
            { id: 'cache', ask: 'Seen supplies moving?', reply: 'Boxes go north to the old orchard.', requires: [], payment: null, tipAbout: 'cache by the orchard' },
            { id: 'more', ask: 'Who guards it?', reply: 'Ask me again with something for my family.', requires: ['cache', 'nothing'], payment: 'rw_inv_gold', tipAbout: 'The colonel' }
          ]
        }
      }
    ])
    const kc = mission.instructions[1]!
    expect(kc.overrides).toMatchObject({ class: 'vn_c_men_01', name: 'Nguyen Van Ba' })
    expect(parseSqf(kc.extra.conversation!)).toEqual([
      [['id', 'cache'], ['text', 'Seen supplies moving?'], ['reply', 'Boxes go north to the old orchard.'], ['tip', [['about', mission.instructions[0]!.id], ['grid', '05260891']]]],
      [['id', 'more'], ['text', 'Who guards it?'], ['reply', 'Ask me again with something for my family.'], ['requires', ['cache']]]
    ])
    expect(dropped).toEqual(["Informant: the payment 'rw_inv_gold' is not one he takes, so that line is free.", "Informant: his tip about 'The colonel' names nothing in the mission, so it points nowhere."])
    expect(errors(mission)).toEqual([])
  })
})

describe('Kit Carson payments', () => {
  it('a line paid with half of the Seiko watch names it in his items', () => {
    const { mission, dropped } = draft([
      { system: 'kitCarson', faction: null, informant: { name: 'Ba', lines: [{ id: 'a', ask: 'Q?', reply: 'Bring me the watch.', requires: [], payment: 'rtbf_sog_watch_1_top', tipAbout: null }] } }
    ])
    expect(dropped).toEqual([])
    expect(mission.instructions[0]!.extra.items).toBe('[["rtbf_sog_watch_1_top", "Seiko Watch top"]]')
    expect(parseSqf(mission.instructions[0]!.extra.conversation!)).toEqual([[['id', 'a'], ['text', 'Q?'], ['reply', 'Bring me the watch.'], ['item', 'rtbf_sog_watch_1_top']]])
  })
})

describe('POO, Civilian Activity and Static Defense pairs', () => {
  it('POO: the grid it shells', () => {
    const { mission } = draft([{ system: 'poo', faction: 'vc', targetGrid: '0976 0681' }])
    expect(mission.instructions[0]!.overrides.targetGrid).toBe('09760681')
    expect(errors(mission)).toEqual([])
  })

  it('Civilian Activity: the fields around the village from the map', () => {
    const { mission } = draft([{ system: 'civilianActivity', faction: null, grid: '04140450' }], 'seal', () => [{ pos: [3990.4, 4329], size: [182, 68.2], dir: 86 }])
    expect(mission.instructions[0]!.extra.fields).toBe('[[["pos", [3990, 4329]], ["size", [182, 68]], ["dir", 86]]]')
    expect(errors(mission)).toEqual([])
  })

  it('pairs guns within 200 m, nearest first; a lone gun stands alone', () => {
    expect(pairsOf(['10001000', '10101000', '10051000', '20002000'])).toEqual([[0, 2], [1], [3]])
  })
})
